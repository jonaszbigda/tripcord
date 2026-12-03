import { beforeEach, describe, expect, it } from "vitest";
import { getTestDb, resetDb, createTestUser } from "../../test/db";
import { createOrgWithOwner } from "../db/orgs";
import { serviceTokens } from "../db/schema";
import {
  createServiceToken,
  findServiceToken,
  generateServiceToken,
  listServiceTokens,
  revokeServiceToken,
} from "./tokens";
import { hasScope, normalizeScopes } from "./scopes";

describe("service tokens", () => {
  beforeEach(async () => {
    await resetDb(getTestDb());
  });

  it("generates a tps_ token and stores only its hash", async () => {
    const generated = generateServiceToken();
    expect(generated.token).toMatch(/^tps_[A-Za-z0-9_-]{20,}$/);
    expect(generated.prefix).toBe(generated.token.slice(0, 12));
    expect(generated.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(generated.hash).not.toContain(generated.token);
  });

  it("creates, finds, lists and revokes an org token", async () => {
    const db = getTestDb();
    const user = await createTestUser(db);
    const org = await createOrgWithOwner(db, user.id, "Acme");
    const created = await createServiceToken(db, {
      orgId: org.id,
      name: "ezweb",
      scopes: ["projects:write", "analytics:read"],
      createdBy: user.id,
    });
    expect(created.serviceToken).toMatchObject({ orgId: org.id, name: "ezweb", prefix: created.token.slice(0, 12) });
    expect(created.serviceToken).not.toHaveProperty("tokenHash");

    const stored = await db.select().from(serviceTokens);
    expect(stored[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored[0].tokenHash).not.toBe(created.token);

    const found = await findServiceToken(db, created.token);
    expect(found?.org.id).toBe(org.id);
    expect(found?.serviceToken.id).toBe(created.serviceToken.id);
    expect(await listServiceTokens(db, org.id)).toHaveLength(1);

    await revokeServiceToken(db, org.id, created.serviceToken.id);
    expect(await findServiceToken(db, created.token)).toBeUndefined();
    expect((await listServiceTokens(db, org.id))[0].revokedAt).not.toBeNull();
  });

  it("does not find a token through another org", async () => {
    const db = getTestDb();
    const user = await createTestUser(db);
    const org = await createOrgWithOwner(db, user.id, "Acme");
    const other = await createOrgWithOwner(db, (await createTestUser(db)).id, "Other");
    const created = await createServiceToken(db, { orgId: org.id, name: "a", scopes: ["projects:read"] });
    expect(await revokeServiceToken(db, other.id, created.serviceToken.id)).toBeUndefined();
    expect(await findServiceToken(db, created.token)).toBeDefined();
  });

  it("validates scopes and implies project read from write", () => {
    expect(normalizeScopes(["projects:write", "analytics:read"])).toEqual(["projects:write", "analytics:read"]);
    expect(normalizeScopes(["nope"])).toBeUndefined();
    expect(hasScope(["projects:write"], "projects:read")).toBe(true);
    expect(hasScope(["analytics:read"], "data:delete")).toBe(false);
  });
});
