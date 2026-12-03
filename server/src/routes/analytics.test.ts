import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  addMember,
  createOrgWithOwner,
} from "../db/orgs";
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
import { buildTestApp, call } from "../../test/http";
import { projects, type Org, type Project } from "../db/schema";

describe("analytics read routes", () => {
  let db: ReturnType<typeof getTestDb>;
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  let org: Org;
  let project: Project;
  let cookie: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    const owner = await createTestUser(db);
    org = await createOrgWithOwner(db, owner.id, "Acme");
    project = (await createTestProject(db, "web", org.id)).project;
    cookie = await sessionCookie(db, owner.id);
    app = await buildTestApp(db);
  });

  const base = () => `/api/orgs/${org.id}/projects/${project.id}/analytics`;

  async function seed() {
    const now = Date.now();
    const visit = await insertTestVisit(db, project.id, {
      sessionId: "s1",
      visitorKey: "va",
      startedAt: new Date(now - 10 * 60_000),
      lastSeenAt: new Date(now - 5 * 60_000),
      entryPath: "/pricing",
      exitPath: "/checkout",
      pageviewCount: 2,
      customEventCount: 1,
      captureCount: 1,
      channel: "organic",
      source: "google",
      referrerHost: "google.com",
      deviceType: "desktop",
      browser: "Chrome",
      os: "Linux",
      country: "PL",
      language: "pl",
    });
    await insertTestPageview(db, project.id, visit.id, {
      sessionId: "s1",
      clientId: "pv1",
      path: "/pricing",
      visitorKey: "va",
      occurredAt: new Date(now - 10 * 60_000),
      channel: "organic",
      source: "google",
      country: "PL",
      deviceType: "desktop",
      browser: "Chrome",
      os: "Linux",
    });
    await insertTestPageview(db, project.id, visit.id, {
      sessionId: "s1",
      clientId: "pv2",
      path: "/checkout",
      visitorKey: "va",
      occurredAt: new Date(now - 5 * 60_000),
      channel: "organic",
      source: "google",
      country: "PL",
      deviceType: "desktop",
      browser: "Chrome",
      os: "Linux",
    });
    await insertTestEvent(db, project.id, visit.id, {
      sessionId: "s1",
      clientId: "ev1",
      name: "cta_click",
      occurredAt: new Date(now - 6 * 60_000),
    });
    await insertTestCapture(db, project.id, { sessionId: "s1" });
    return visit;
  }

  it("returns zeroed analytics for an empty project", async () => {
    const overview = await call(app, "GET", `${base()}/overview`, { cookie });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({
      totals: { pageviews: 0, visitors: 0, sessions: 0, events: 0, captures: 0 },
      meta: { uniqueVisitorsAreDaily: true },
    });
    expect((await call(app, "GET", `${base()}/pages`, { cookie })).json()).toMatchObject({ pages: [] });
    expect((await call(app, "GET", `${base()}/sessions`, { cookie })).json()).toMatchObject({ sessions: [] });
  });

  it("serves overview, reports, sessions and detail to a member", async () => {
    const member = await createTestUser(db);
    await addMember(db, org.id, member.id, "member");
    const memberCookie = await sessionCookie(db, member.id);
    const visit = await seed();

    const overview = await call(app, "GET", `${base()}/overview?compare=true`, { cookie: memberCookie });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({
      totals: { pageviews: 2, visitors: 1, sessions: 1, events: 1, captures: 1, bounceRate: 0 },
      previous: { pageviews: 0 },
    });

    expect((await call(app, "GET", `${base()}/timeseries?metric=visitors`, { cookie })).statusCode).toBe(200);
    expect((await call(app, "GET", `${base()}/pages`, { cookie })).json().pages).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "/pricing", pageviews: 1 })])
    );
    expect((await call(app, "GET", `${base()}/sources`, { cookie })).json().sources[0]).toMatchObject({
      channel: "organic",
      source: "google",
    });
    expect((await call(app, "GET", `${base()}/audience`, { cookie })).json().countries).toEqual([
      { name: "PL", visitors: 1, pageviews: 2 },
    ]);
    expect((await call(app, "GET", `${base()}/events`, { cookie })).json().events[0]).toMatchObject({
      name: "cta_click",
      count: 1,
    });
    expect((await call(app, "GET", `${base()}/realtime`, { cookie })).statusCode).toBe(200);

    const sessions = await call(app, "GET", `${base()}/sessions`, { cookie });
    expect(sessions.json().sessions[0]).toMatchObject({ sessionId: "s1", visitId: visit.id });

    const detail = await call(app, "GET", `${base()}/sessions/s1`, { cookie });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().pageviews).toHaveLength(2);
    expect((await call(app, "GET", `${base()}/sessions/missing`, { cookie })).statusCode).toBe(404);
  });

  it("validates ranges and time zones", async () => {
    expect((await call(app, "GET", `${base()}/overview?range=1y`, { cookie })).statusCode).toBe(400);
    expect((await call(app, "GET", `${base()}/overview?tz=Not/AZone`, { cookie })).statusCode).toBe(400);
    expect((await call(app, "GET", `${base()}/pages?limit=0`, { cookie })).statusCode).toBe(400);
  });

  it("accepts 90d and applies filters consistently", async () => {
    await seed();
    expect((await call(app, "GET", `${base()}/overview?range=90d`, { cookie })).statusCode).toBe(200);
    const filtered = await call(app, "GET", `${base()}/overview?path=/pricing&channel=organic`, { cookie });
    expect(filtered.json().totals.pageviews).toBe(1);
    const missed = await call(app, "GET", `${base()}/overview?channel=social`, { cookie });
    expect(missed.json().totals.pageviews).toBe(0);
  });

  it("reports persistent identity honesty", async () => {
    await db.update(projects).set({ identityMode: "persistent" }).where(eq(projects.id, project.id));
    const overview = await call(app, "GET", `${base()}/overview`, { cookie });
    expect(overview.json().meta).toMatchObject({ identityMode: "persistent", uniqueVisitorsAreDaily: false });
  });

  it("streams NDJSON and escapes CSV", async () => {
    await seed();
    const ndjson = await call(app, "GET", `${base()}/export?format=ndjson`, { cookie });
    expect(ndjson.statusCode).toBe(200);
    expect(ndjson.headers["content-type"]).toContain("application/x-ndjson");
    const lines = ndjson.body.trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map((row) => row.type).sort()).toEqual(["capture", "event", "pageview", "pageview", "visit"]);

    const csv = await call(app, "GET", `${base()}/export?format=csv&report=pages`, { cookie });
    expect(csv.statusCode).toBe(200);
    expect(csv.body.split("\n")[0]).toBe("path,pageviews,visitors,entries,exits,bounceRate,avgDurationMs");
    expect(csv.body).toContain("/pricing");
  });

  it("exports an empty CSV with a header only", async () => {
    const csv = await call(app, "GET", `${base()}/export?format=csv&report=events`, { cookie });
    expect(csv.statusCode).toBe(200);
    expect(csv.body.trim()).toBe("name,count,uniqueSessions,lastSeen");
  });
});
