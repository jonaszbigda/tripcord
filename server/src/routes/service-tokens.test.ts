import { beforeEach, describe, expect, it } from "vitest";
import { addMember, createOrgWithOwner } from "../db/orgs";
import { createTestUser, getTestDb, resetDb, sessionCookie } from "../../test/db";
import { buildTestApp, call } from "../../test/http";
import { serviceTokens, type Org } from "../db/schema";

describe("service token management routes", () => {
  let db: ReturnType<typeof getTestDb>;
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  let org: Org;
  let ownerCookie: string;
  let memberCookie: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    const owner = await createTestUser(db);
    const member = await createTestUser(db);
    org = await createOrgWithOwner(db, owner.id, "Acme");
    await addMember(db, org.id, member.id, "member");
    ownerCookie = await sessionCookie(db, owner.id);
    memberCookie = await sessionCookie(db, member.id);
    app = await buildTestApp(db);
  });

  it("lets an owner create, list and revoke a token, showing it once", async () => {
    const base = `/api/orgs/${org.id}/service-tokens`;
    const created = await call(app, "POST", base, {
      cookie: ownerCookie,
      body: { name: "ezweb", scopes: ["projects:write", "analytics:read"] },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().token).toMatch(/^tps_/);
    expect(created.json().serviceToken).toMatchObject({
      name: "ezweb",
      scopes: ["projects:write", "analytics:read"],
      prefix: created.json().token.slice(0, 12),
    });
    expect(created.json().serviceToken).not.toHaveProperty("tokenHash");

    const listed = await call(app, "GET", base, { cookie: ownerCookie });
    expect(listed.json().tokens).toHaveLength(1);
    expect(listed.json().tokens[0]).not.toHaveProperty("token");

    const revoked = await call(app, "POST", `${base}/${created.json().serviceToken.id}/revoke`, {
      cookie: ownerCookie,
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().serviceToken.revokedAt).toEqual(expect.any(String));
    expect(await db.select().from(serviceTokens)).toHaveLength(1);
  });

  it("rejects members and invalid scopes", async () => {
    const base = `/api/orgs/${org.id}/service-tokens`;
    expect((await call(app, "GET", base, { cookie: memberCookie })).statusCode).toBe(403);
    expect(
      (await call(app, "POST", base, { cookie: memberCookie, body: { name: "x", scopes: ["analytics:read"] } })).statusCode
    ).toBe(403);
    expect(
      (await call(app, "POST", base, { cookie: ownerCookie, body: { name: "x", scopes: ["nope"] } })).statusCode
    ).toBe(400);
    expect(
      (await call(app, "POST", base, { cookie: ownerCookie, body: { name: "x", scopes: [] } })).statusCode
    ).toBe(400);
  });
});
