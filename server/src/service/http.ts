import type { FastifyReply, FastifyRequest } from "fastify";
import type { Database } from "../db/client";
import { findServiceToken, touchServiceToken } from "./tokens";
import { hasScope, type ServiceScope } from "./scopes";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by requireServiceToken. */
    service?: { tokenId: string; orgId: string; scopes: string[] };
  }
}

export function readServiceToken(headers: Record<string, string | string[] | undefined>): string | undefined {
  const header = headers["x-tripcord-service"];
  if (typeof header === "string" && header.length > 0) {
    return header;
  }
  const authorization = headers["authorization"];
  if (typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice("bearer ".length).trim();
    return token.length > 0 ? token : undefined;
  }
  return undefined;
}

/**
 * Bearer-only auth for /api/service. It never reads cookies, so a browser
 * session cannot reach the service API by accident.
 */
export function requireServiceToken(db: Database, scope?: ServiceScope) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = readServiceToken(request.headers);
    if (!token) {
      return reply.code(401).send({ error: "Missing service token" });
    }
    const found = await findServiceToken(db, token);
    if (!found) {
      return reply.code(401).send({ error: "Invalid service token" });
    }
    if (scope && !hasScope(found.serviceToken.scopes, scope)) {
      return reply.code(403).send({ error: "Insufficient service token scope" });
    }
    request.service = {
      tokenId: found.serviceToken.id,
      orgId: found.serviceToken.orgId,
      scopes: found.serviceToken.scopes,
    };
    void touchServiceToken(db, found.serviceToken.id).catch(() => undefined);
  };
}
