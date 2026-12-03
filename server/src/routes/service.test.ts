import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  createTestProject,
  createTestUser,
  getTestDb,
  insertTestCapture,
  insertTestEvent,
  insertTestPageview,
  insertTestVisit,
  resetDb,
  sessionCookie,
} from "../../test/db";
import { buildTestApp } from "../../test/http";
import { createOrgWithOwner } from "../db/orgs";
import { createServiceToken } from "../service/tokens";
import { SERVICE_SCOPES } from "../service/scopes";
import { captures, events, pageviews, projects, serviceTokens, visits, type Org, type Project } from "../db/schema";

describe("service API", () => {
  let db: ReturnType<typeof getTestDb>;
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  let org: Org;
  let otherOrg: Org;
  let project: Project;
  let token: string;
  let readOnlyToken: string;
  let cookie: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    const owner = await createTestUser(db);
    org = await createOrgWithOwner(db, owner.id, "Acme");
    project = (await createTestProject(db, "web", org.id)).project;
    otherOrg = await createOrgWithOwner(db, (await createTestUser(db)).id, "Other");
    cookie = await sessionCookie(db, owner.id);
    app = await buildTestApp(db);
    token = (await createServiceToken(db, { orgId: org.id, name: "ezweb", scopes: [...SERVICE_SCOPES], createdBy: owner.id }))
      .token;
    readOnlyToken = (await createServiceToken(db, { orgId: org.id, name: "reader", scopes: ["analytics:read"] }))
      .token;
  });

  async function svc(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) {
    return app.inject({
      method,
      url,
      headers: {
        ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { payload: options.body as object }),
    });
  }

  async function seed() {
    const now = Date.now();
    const visit = await insertTestVisit(db, project.id, {
      sessionId: "s1",
      visitorKey: "visitor-1",
      startedAt: new Date(now - 10 * 60_000),
      lastSeenAt: new Date(now - 5 * 60_000),
      entryPath: "/pricing",
      exitPath: "/checkout",
      pageviewCount: 1,
      customEventCount: 1,
      captureCount: 1,
      channel: "organic",
      source: "google",
    });
    await insertTestPageview(db, project.id, visit.id, { sessionId: "s1", path: "/pricing", visitorKey: "visitor-1" });
    await insertTestEvent(db, project.id, visit.id, { sessionId: "s1", name: "cta_click" });
    await insertTestCapture(db, project.id, { sessionId: "s1" });
    return visit;
  }

  it("requires a bearer token and never falls back to a cookie", async () => {
    expect((await svc("GET", "/api/service/me")).statusCode).toBe(401);
    expect((await svc("GET", "/api/service/me", { token: "tps_bad" })).statusCode).toBe(401);
    const cookieOnly = await app.inject({
      method: "GET",
      url: "/api/service/me",
      headers: { cookie },
    });
    expect(cookieOnly.statusCode).toBe(401);
    expect((await svc("GET", "/api/service/me", { token })).statusCode).toBe(200);
  });

  it("keeps cookie routes CSRF-protected and unreachable with a service token", async () => {
    const noOrigin = await app.inject({
      method: "POST",
      url: `/api/orgs/${org.id}/projects`,
      headers: { cookie },
      payload: { name: "x" },
    });
    expect(noOrigin.statusCode).toBe(403);
    const serviceOnCookieRoute = await app.inject({
      method: "GET",
      url: `/api/orgs/${org.id}/projects`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(serviceOnCookieRoute.statusCode).toBe(401);
  });

  it("creates projects, upserts by externalId and scopes reads to the org", async () => {
    const created = await svc("POST", "/api/service/projects", {
      token,
      body: { name: "Kowalski", externalId: "ezweb:42", timezone: "Europe/Warsaw", retentionDays: 30 },
    });
    expect(created.statusCode).toBe(201);
    const createdId = created.json().project.id;
    expect(created.json().project).toMatchObject({ externalId: "ezweb:42", timezone: "Europe/Warsaw", retentionDays: 30 });

    const duplicate = await svc("POST", "/api/service/projects", {
      token,
      body: { name: "Again", externalId: "ezweb:42" },
    });
    expect(duplicate.statusCode).toBe(409);

    const update = await svc("PUT", "/api/service/projects/ezweb%3A42", {
      token,
      body: { name: "Renamed" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json().project).toMatchObject({ id: createdId, name: "Renamed", externalId: "ezweb:42" });

    const upsertNew = await svc("PUT", "/api/service/projects/ezweb%3A99", {
      token,
      body: { name: "New tenant" },
    });
    expect(upsertNew.statusCode).toBe(201);
    expect((await svc("GET", "/api/service/projects/ezweb%3A99", { token })).statusCode).toBe(404);

    const list = await svc("GET", "/api/service/projects?limit=1", { token });
    expect(list.statusCode).toBe(200);
    expect(list.json().projects).toHaveLength(1);
    expect(list.json().nextCursor).toEqual(expect.any(String));

    // A project from another org is invisible by id.
    const foreign = (await createTestProject(db, "foreign", otherOrg.id)).project;
    expect((await svc("GET", `/api/service/projects/${foreign.id}`, { token })).statusCode).toBe(404);
    expect((await svc("DELETE", `/api/service/projects/${foreign.id}`, { token })).statusCode).toBe(404);
  });

  it("validates project settings", async () => {
    expect((await svc("POST", "/api/service/projects", { token, body: { name: "" } })).statusCode).toBe(400);
    expect(
      (await svc("POST", "/api/service/projects", { token, body: { name: "x", timezone: "Not/AZone" } })).statusCode
    ).toBe(400);
    expect(
      (await svc("POST", "/api/service/projects", { token, body: { name: "x", retentionDays: 0 } })).statusCode
    ).toBe(400);
    expect(
      (await svc("POST", "/api/service/projects", {
        token,
        body: { name: "x", allowedOrigins: ["not a url"] },
      })).statusCode
    ).toBe(400);
    const ok = await svc("POST", "/api/service/projects", {
      token,
      body: { name: "x", allowedOrigins: ["https://Example.com/path"], identityMode: "persistent" },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().project.allowedOrigins).toEqual(["https://example.com"]);
  });

  it("mints, lists and revokes project keys", async () => {
    const minted = await svc("POST", `/api/service/projects/${project.id}/keys`, { token, body: { name: "prod" } });
    expect(minted.statusCode).toBe(201);
    expect(minted.json().key).toMatch(/^tpk_/);
    const keyId = minted.json().apiKey.id;
    expect(minted.json().apiKey).toMatchObject({ name: "prod" });

    const listed = await svc("GET", `/api/service/projects/${project.id}/keys`, { token });
    expect(listed.json().keys).toHaveLength(2);

    const revoked = await svc("POST", `/api/service/projects/${project.id}/keys/${keyId}/revoke`, { token });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().apiKey.revokedAt).toEqual(expect.any(String));
  });

  it("enforces scopes", async () => {
    expect((await svc("POST", "/api/service/projects", { token: readOnlyToken, body: { name: "x" } })).statusCode).toBe(
      403
    );
    expect((await svc("GET", `/api/service/projects/${project.id}/analytics/overview`, { token: readOnlyToken })).statusCode).toBe(
      200
    );
    expect((await svc("GET", `/api/service/projects/${project.id}/timelines`, { token: readOnlyToken })).statusCode).toBe(
      403
    );
  });

  it("serves analytics, sessions and timelines with matching shapes", async () => {
    const visit = await seed();
    const overview = await svc("GET", `/api/service/projects/${project.id}/analytics/overview?range=7d`, { token });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({ totals: { pageviews: 1, sessions: 1, events: 1 } });

    const pages = await svc("GET", `/api/service/projects/${project.id}/analytics/pages`, { token });
    expect(pages.json().pages[0]).toMatchObject({ path: "/pricing" });

    const sessions = await svc("GET", `/api/service/projects/${project.id}/sessions`, { token });
    expect(sessions.json().sessions[0]).toMatchObject({ sessionId: "s1", visitId: visit.id });

    const detail = await svc("GET", `/api/service/projects/${project.id}/sessions/s1`, { token });
    expect(detail.json().pageviews).toHaveLength(1);

    const timelines = await svc("GET", `/api/service/projects/${project.id}/timelines`, { token });
    expect(timelines.statusCode).toBe(200);
    expect(timelines.json().sessions[0].sessionId).toBe("s1");
    const summary = await svc("GET", `/api/service/projects/${project.id}/timelines/summary`, { token });
    expect(summary.json().topReasons[0].type).toBe("error");
    const timeline = await svc("GET", `/api/service/projects/${project.id}/timelines/s1`, { token });
    expect(timeline.json().captures).toHaveLength(1);
    expect((await svc("GET", `/api/service/projects/${project.id}/timelines/tags`, { token })).statusCode).toBe(200);
  });

  it("exports NDJSON and deletes sessions and visitors", async () => {
    await seed();
    const exported = await svc("GET", `/api/service/projects/${project.id}/export`, { token });
    expect(exported.statusCode).toBe(200);
    expect(exported.body.trim().split("\n").length).toBeGreaterThanOrEqual(4);

    expect((await svc("DELETE", `/api/service/projects/${project.id}/sessions/s1`, { token })).statusCode).toBe(204);
    expect(await db.select().from(pageviews)).toEqual([]);
    expect(await db.select().from(events)).toEqual([]);
    expect(await db.select().from(visits)).toEqual([]);
    // Captures are historical markers: they stay.
    expect(await db.select().from(captures)).toHaveLength(1);

    const other = await insertTestVisit(db, project.id, { sessionId: "s2", visitorKey: "visitor-2" });
    await insertTestPageview(db, project.id, other.id, { sessionId: "s2", visitorKey: "visitor-2" });
    expect((await svc("DELETE", `/api/service/projects/${project.id}/visitors/visitor-2`, { token })).statusCode).toBe(204);
    expect(await db.select().from(visits).where(eq(visits.sessionId, "s2"))).toEqual([]);
    expect(await db.select().from(pageviews)).toEqual([]);
  });

  it("deletes a project and its data", async () => {
    await seed();
    expect((await svc("DELETE", `/api/service/projects/${project.id}`, { token })).statusCode).toBe(204);
    expect(await db.select().from(projects).where(eq(projects.id, project.id))).toEqual([]);
    expect(await db.select().from(serviceTokens).where(eq(serviceTokens.orgId, org.id))).toHaveLength(2);
  });

  it("rate-limits by token", async () => {
    const limited = await buildTestApp(db, { serviceRateLimitMax: 1 });
    const first = await limited.inject({
      method: "GET",
      url: "/api/service/me",
      headers: { authorization: `Bearer ${token}` },
    });
    const second = await limited.inject({
      method: "GET",
      url: "/api/service/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(429);
  });
});
