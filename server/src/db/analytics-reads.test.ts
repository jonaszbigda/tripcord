import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  createTestProject,
  getTestDb,
  insertTestCapture,
  insertTestEvent,
  insertTestPageview,
  insertTestVisit,
  resetDb,
} from "../../test/db";
import type { Database } from "./client";
import {
  decodeVisitCursor,
  getAudience,
  getEvents,
  getOverview,
  getPages,
  getRealtime,
  getSources,
  getVisit,
  listVisits,
  type AnalyticsFilters,
} from "./analytics-reads";
import { projects, type Project } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
const base: AnalyticsFilters = { range: "7d", timezone: "UTC" };

function filters(over: Partial<AnalyticsFilters> = {}): AnalyticsFilters {
  return { ...base, ...over };
}

describe("analytics reads", () => {
  let db: Database;
  let project: Project;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    project = (await createTestProject(db)).project;
  });

  async function seed() {
    const now = Date.now();
    const a = await insertTestVisit(db, project.id, {
      sessionId: "a",
      visitorKey: "va",
      startedAt: new Date(now - 20 * 60_000),
      lastSeenAt: new Date(now - 10 * 60_000),
      entryPath: "/",
      exitPath: "/pricing",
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
    const b = await insertTestVisit(db, project.id, {
      sessionId: "b",
      visitorKey: "vb",
      startedAt: new Date(now - 30 * 60_000),
      lastSeenAt: new Date(now - 29 * 60_000),
      entryPath: "/pricing",
      exitPath: "/pricing",
      pageviewCount: 1,
      channel: "social",
      source: "x",
      referrerHost: "x.com",
      deviceType: "mobile",
      browser: "Safari",
      os: "iOS",
      country: "DE",
      language: "de",
    });
    await insertTestPageview(db, project.id, a.id, { sessionId: "a", clientId: "pv1", path: "/", visitorKey: "va", occurredAt: new Date(now - 20 * 60_000), channel: "organic", source: "google", country: "PL", deviceType: "desktop", browser: "Chrome", os: "Linux" });
    await insertTestPageview(db, project.id, a.id, { sessionId: "a", clientId: "pv2", path: "/pricing", visitorKey: "va", occurredAt: new Date(now - 10 * 60_000), channel: "organic", source: "google", country: "PL", deviceType: "desktop", browser: "Chrome", os: "Linux" });
    await insertTestPageview(db, project.id, b.id, { sessionId: "b", clientId: "pv3", path: "/pricing", visitorKey: "vb", occurredAt: new Date(now - 30 * 60_000), channel: "social", source: "x", country: "DE", deviceType: "mobile", browser: "Safari", os: "iOS" });
    await insertTestEvent(db, project.id, a.id, { sessionId: "a", clientId: "ev1", name: "cta_click", occurredAt: new Date(now - 15 * 60_000) });
    await insertTestCapture(db, project.id, { sessionId: "a", receivedAt: new Date(now - 12 * 60_000).toISOString().replace("T", " ").replace("Z", "") });
    return { a, b };
  }

  it("returns zeroed data for an empty project", async () => {
    const overview = await getOverview(db, project, filters());
    expect(overview.totals).toEqual({
      pageviews: 0,
      visitors: 0,
      sessions: 0,
      events: 0,
      captures: 0,
      bounceRate: 0,
      avgDurationMs: 0,
    });
    expect(overview.series.length).toBeGreaterThan(0);
    expect(await getPages(db, project, filters())).toMatchObject({ pages: [] });
    expect((await getSources(db, project, filters())).sources).toEqual([]);
    expect((await getEvents(db, project, filters())).events).toEqual([]);
    expect((await listVisits(db, project, filters(), { limit: 10 })).sessions).toEqual([]);
    expect((await getRealtime(db, project, filters())).activeVisitors).toBe(0);
  });

  it("computes totals, bounce rate and average duration", async () => {
    await seed();
    const overview = await getOverview(db, project, filters());
    expect(overview.totals.pageviews).toBe(3);
    expect(overview.totals.visitors).toBe(2);
    expect(overview.totals.sessions).toBe(2);
    expect(overview.totals.events).toBe(1);
    expect(overview.totals.captures).toBe(1);
    expect(overview.totals.bounceRate).toBe(0.5);
    expect(overview.totals.avgDurationMs).toBe(5.5 * 60_000);
    expect(overview.meta).toMatchObject({
      range: "7d",
      timezone: "UTC",
      interval: "day",
      identityMode: "cookieless",
      uniqueVisitorsAreDaily: true,
      includeBots: false,
    });
    expect(overview.series.reduce((n, row) => n + row.pageviews, 0)).toBe(3);
  });

  it("reports the previous period when compare is on", async () => {
    await seed();
    const old = await insertTestVisit(db, project.id, {
      sessionId: "old",
      visitorKey: "vold",
      startedAt: new Date(Date.now() - 10 * DAY),
      lastSeenAt: new Date(Date.now() - 10 * DAY + 60_000),
      pageviewCount: 1,
      entryPath: "/old",
      exitPath: "/old",
    });
    await insertTestPageview(db, project.id, old.id, { sessionId: "old", visitorKey: "vold", occurredAt: new Date(Date.now() - 10 * DAY) });

    const current = await getOverview(db, project, filters(), true);
    expect(current.previous?.pageviews).toBe(1);
    expect(current.previous?.sessions).toBe(1);
    expect(current.totals.pageviews).toBe(3);
  });

  it("excludes bots by default and can include or show only them", async () => {
    await seed();
    const bot = await insertTestVisit(db, project.id, {
      sessionId: "bot",
      isBot: true,
      startedAt: new Date(),
      lastSeenAt: new Date(),
      pageviewCount: 1,
      entryPath: "/bot",
    });
    await insertTestPageview(db, project.id, bot.id, { sessionId: "bot", path: "/bot", isBot: true });

    expect((await getOverview(db, project, filters())).totals.pageviews).toBe(3);
    expect((await getOverview(db, project, filters({ bots: "include" }))).totals.pageviews).toBe(4);
    expect((await getOverview(db, project, filters({ bots: "only" }))).totals.pageviews).toBe(1);
    expect((await getOverview(db, project, filters({ includeBots: true }))).totals.pageviews).toBe(4);
  });

  it("reports pages with entries, exits, bounce rate and average time", async () => {
    await seed();
    const { pages } = await getPages(db, project, filters());
    const pricing = pages.find((page) => page.path === "/pricing");
    expect(pricing).toMatchObject({ pageviews: 2, visitors: 2, entries: 1, exits: 2 });
    expect(pricing?.bounceRate).toBe(1);
    expect(pricing?.avgDurationMs).toBe(60_000);
  });

  it("groups sources and applies filters consistently", async () => {
    await seed();
    const { sources } = await getSources(db, project, filters());
    expect(sources.find((row) => row.channel === "organic")).toMatchObject({
      source: "google",
      referrerHost: "google.com",
      visitors: 1,
      sessions: 1,
      pageviews: 2,
    });
    expect((await getOverview(db, project, filters({ channel: "social" }))).totals.pageviews).toBe(1);
    expect((await getPages(db, project, filters({ path: "/pricing" }))).pages.map((p) => p.path)).toEqual(["/pricing"]);
  });

  it("reports audience dimensions", async () => {
    await seed();
    const audience = await getAudience(db, project, filters());
    expect(audience.devices).toEqual(
      expect.arrayContaining([
        { name: "desktop", visitors: 1, pageviews: 2 },
        { name: "mobile", visitors: 1, pageviews: 1 },
      ])
    );
    expect(audience.browsers.map((row) => row.name).sort()).toEqual(["Chrome", "Safari"]);
    expect(audience.countries.map((row) => row.name).sort()).toEqual(["DE", "PL"]);
  });

  it("reports events with unique sessions and last seen", async () => {
    await seed();
    const { events } = await getEvents(db, project, filters());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ name: "cta_click", count: 1, uniqueSessions: 1 });
    expect((await getOverview(db, project, filters({ event: "cta_click" }))).totals.pageviews).toBe(2);
    expect((await getEvents(db, project, filters({ event: "missing" }))).events).toEqual([]);
  });

  it("lists visits newest first and pages them with a cursor", async () => {
    await seed();
    const first = await listVisits(db, project, filters(), { limit: 1 });
    expect(first.sessions.map((row) => row.sessionId)).toEqual(["a"]);
    expect(first.sessions[0].isBounce).toBe(false);
    expect(first.nextCursor).not.toBeNull();
    const cursor = decodeVisitCursor(first.nextCursor as string);
    expect(cursor?.sessionId).toBe("a");
    const second = await listVisits(db, project, filters(), { limit: 1, cursor });
    expect(second.sessions.map((row) => row.sessionId)).toEqual(["b"]);
    expect(second.sessions[0].isBounce).toBe(true);
    expect(second.nextCursor).toBeNull();
  });

  it("returns a visit with its pageviews, events, captures and timeline", async () => {
    await seed();
    await db.update(projects).set({ identityMode: "persistent" }).where(eq(projects.id, project.id));
    const [updated] = await db.select().from(projects).where(eq(projects.id, project.id));
    const detail = await getVisit(db, updated, "a");
    expect(detail?.visit).toMatchObject({ sessionId: "a", pageviewCount: 2, customEventCount: 1, captureCount: 1 });
    expect(detail?.pageviews.map((row) => row.path)).toEqual(["/", "/pricing"]);
    expect(detail?.events.map((row) => row.name)).toEqual(["cta_click"]);
    expect(detail?.captures).toHaveLength(1);
    expect(detail?.timeline).toEqual([{ timestamp: 1, type: "custom", name: "step" }]);
    expect(await getVisit(db, updated, "missing")).toBeUndefined();
    const overview = await getOverview(db, updated, filters());
    expect(overview.meta.uniqueVisitorsAreDaily).toBe(false);
  });

  it("reports realtime from the last five minutes", async () => {
    await seed();
    const now = Date.now();
    const visit = await insertTestVisit(db, project.id, {
      sessionId: "live",
      visitorKey: "vlive",
      startedAt: new Date(now),
      lastSeenAt: new Date(now),
      pageviewCount: 1,
    });
    await insertTestPageview(db, project.id, visit.id, { sessionId: "live", visitorKey: "vlive", path: "/live", occurredAt: new Date(now) });
    const realtime = await getRealtime(db, project, filters());
    expect(realtime.activeVisitors).toBe(1);
    expect(realtime.pageviews).toBe(1);
    expect(realtime.paths).toEqual([{ path: "/live", visitors: 1 }]);
  });
});
