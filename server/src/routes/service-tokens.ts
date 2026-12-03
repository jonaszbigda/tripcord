import type { FastifyInstance } from "fastify";
import { requireMembership, requireUser, currentUser } from "../auth/http";
import { isUuid } from "../uuid";
import { createServiceToken, listServiceTokens, revokeServiceToken } from "../service/tokens";
import { normalizeScopes } from "../service/scopes";
import type { ApiContext } from "./context";
import { httpError } from "./errors";

type OrgParams = { orgId: string };
type TokenParams = OrgParams & { tokenId: string };

export function registerServiceTokenRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { db } = ctx;
  const asOwner = [requireUser(db, ctx.emailVerification), requireMembership(db, "owner")];

  app.get<{ Params: OrgParams }>(
    "/api/orgs/:orgId/service-tokens",
    { preValidation: asOwner },
    async (request) => ({ tokens: await listServiceTokens(db, request.params.orgId) })
  );

  app.post<{ Params: OrgParams; Body: { name: string; scopes: string[] } }>(
    "/api/orgs/:orgId/service-tokens",
    {
      preValidation: asOwner,
      schema: {
        body: {
          type: "object",
          required: ["name", "scopes"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: 100 },
            scopes: {
              type: "array",
              minItems: 1,
              maxItems: 7,
              uniqueItems: true,
              items: { type: "string", maxLength: 40 },
            },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const name = request.body.name.trim();
      if (!name) throw httpError(400, "Token name is required");
      const scopes = normalizeScopes(request.body.scopes);
      if (!scopes) throw httpError(400, "Unknown scope");
      const created = await createServiceToken(db, {
        orgId: request.params.orgId,
        name,
        scopes,
        createdBy: currentUser(request).id,
      });
      return reply.code(201).send(created);
    }
  );

  app.post<{ Params: TokenParams }>(
    "/api/orgs/:orgId/service-tokens/:tokenId/revoke",
    { preValidation: asOwner },
    async (request) => {
      const { orgId, tokenId } = request.params;
      const token = isUuid(tokenId) ? await revokeServiceToken(db, orgId, tokenId) : undefined;
      if (!token) throw httpError(404, "Not Found");
      return { serviceToken: token };
    }
  );
}
