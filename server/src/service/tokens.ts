import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { orgs, serviceTokens, type Org, type ServiceToken } from "../db/schema";
import type { ServiceScope } from "./scopes";

const TOKEN_PREFIX = "tps_";
const TOKEN_RANDOM_BYTES = 32;
const DISPLAY_PREFIX_LENGTH = 12;

export type ServiceTokenSummary = Pick<
  ServiceToken,
  "id" | "orgId" | "name" | "prefix" | "scopes" | "createdAt" | "lastUsedAt" | "revokedAt"
>;

export interface GeneratedServiceToken {
  token: string;
  prefix: string;
  hash: string;
}

export function hashServiceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateServiceToken(): GeneratedServiceToken {
  const token = TOKEN_PREFIX + randomBytes(TOKEN_RANDOM_BYTES).toString("base64url");
  return { token, prefix: token.slice(0, DISPLAY_PREFIX_LENGTH), hash: hashServiceToken(token) };
}

const summaryColumns = {
  id: serviceTokens.id,
  orgId: serviceTokens.orgId,
  name: serviceTokens.name,
  prefix: serviceTokens.prefix,
  scopes: serviceTokens.scopes,
  createdAt: serviceTokens.createdAt,
  lastUsedAt: serviceTokens.lastUsedAt,
  revokedAt: serviceTokens.revokedAt,
};

export interface CreatedServiceToken {
  serviceToken: ServiceTokenSummary;
  /** Plaintext: shown once, never stored. */
  token: string;
}

export async function createServiceToken(
  db: Database,
  input: { orgId: string; name: string; scopes: ServiceScope[]; createdBy?: string | null }
): Promise<CreatedServiceToken> {
  const generated = generateServiceToken();
  const [serviceToken] = await db
    .insert(serviceTokens)
    .values({
      orgId: input.orgId,
      name: input.name,
      tokenHash: generated.hash,
      prefix: generated.prefix,
      scopes: input.scopes,
      createdBy: input.createdBy ?? null,
    })
    .returning(summaryColumns);
  return { serviceToken, token: generated.token };
}

export async function findServiceToken(
  db: Database,
  token: string
): Promise<{ serviceToken: ServiceTokenSummary; org: Org } | undefined> {
  const [row] = await db
    .select({ serviceToken: summaryColumns, org: orgs })
    .from(serviceTokens)
    .innerJoin(orgs, eq(serviceTokens.orgId, orgs.id))
    .where(and(eq(serviceTokens.tokenHash, hashServiceToken(token)), isNull(serviceTokens.revokedAt)))
    .limit(1);
  return row;
}

export async function listServiceTokens(db: Database, orgId: string): Promise<ServiceTokenSummary[]> {
  return db.select(summaryColumns).from(serviceTokens).where(eq(serviceTokens.orgId, orgId)).orderBy(asc(serviceTokens.createdAt));
}

export async function revokeServiceToken(
  db: Database,
  orgId: string,
  tokenId: string
): Promise<ServiceTokenSummary | undefined> {
  const [revoked] = await db
    .update(serviceTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(serviceTokens.id, tokenId), eq(serviceTokens.orgId, orgId), isNull(serviceTokens.revokedAt)))
    .returning(summaryColumns);
  if (revoked) return revoked;
  const [existing] = await db
    .select(summaryColumns)
    .from(serviceTokens)
    .where(and(eq(serviceTokens.id, tokenId), eq(serviceTokens.orgId, orgId)))
    .limit(1);
  return existing;
}

/** At most one write per token per hour, keeping a busy API cheap. */
export async function touchServiceToken(db: Database, tokenId: string): Promise<void> {
  await db
    .update(serviceTokens)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(serviceTokens.id, tokenId),
        or(isNull(serviceTokens.lastUsedAt), lt(serviceTokens.lastUsedAt, sql`now() - interval '1 hour'`))
      )
    );
}

/** CLI convenience: revoke any token without knowing its org. */
export async function revokeServiceTokenById(
  db: Database,
  tokenId: string
): Promise<ServiceTokenSummary | undefined> {
  const [token] = await db
    .select(summaryColumns)
    .from(serviceTokens)
    .where(eq(serviceTokens.id, tokenId))
    .limit(1);
  return token ? revokeServiceToken(db, token.orgId, tokenId) : undefined;
}
