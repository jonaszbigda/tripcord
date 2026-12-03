import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestProject, getTestDb, resetDb } from "../../test/db";
import type { Database } from "./client";
import { recordCollect, type CollectInput } from "./analytics-writes";
import { events, pageviews, visits, type Project } from "./schema";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

describe("recordCollect", () => {
  let db: Database;
  let project: Project;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    project = (await createTestProject(db)).project;
  });

  const collect = (over: Partial<CollectInput> = {}) =>
    recordCollect(db, {
      project,
      sessionId: "s1",
      ip: "203.0.113.5",
      userAgent: UA,
      pageviews: [
        {
          id: "pv1",
          url: "https://shop.example.com/pricing?utm_source=newsletter&utm_medium=email&email=x@y.z",
          title: "Pricing",
          referrer: "https://www.google.com/search?q=shoes",
          occurredAt: Date.now() - 10_000,
          meta: { screen: "1440x900" },
        },
      ],
      events: [{ id: "ev1", name: "cta_click", data: { label: "hero" }, occurredAt: Date.now() - 5_000 }],
      context: { language: "pl-PL" },
      ...over,
    });

  async function visitRow(sessionId = "s1") {
    const [row] = await db
      .select()
      .from(visits)
      .where(and(eq(visits.projectId, project.id), eq(visits.sessionId, sessionId)));
    return row;
  }

  it("creates a visit, pageviews and events in one collect", async () => {
    const result = await collect();
    expect(result).toMatchObject({ sessionId: "s1", pageviews: 1, events: 1 });
    const visit = await visitRow();
    expect(visit).toMatchObject({
      pageviewCount: 1,
      customEventCount: 1,
      captureCount: 0,
      entryPath: "/pricing",
      exitPath: "/pricing",
      channel: "email",
      source: "newsletter",
      medium: "email",
      deviceType: "desktop",
      browser: "Chrome",
      os: "Windows",
      language: "pl-PL",
      isBot: false,
    });
    expect(visit.durationMs).toBe(5000);
    expect(await db.select().from(pageviews)).toHaveLength(1);
    expect(await db.select().from(events)).toHaveLength(1);
    const [pageview] = await db.select().from(pageviews);
    expect(pageview.url).toBe("https://shop.example.com/pricing?utm_source=newsletter&utm_medium=email");
    expect(pageview.referrer).toBe("https://www.google.com/search?q=shoes");
  });

  it("does not double-count a retried collect with the same ids", async () => {
    await collect();
    const before = await visitRow();
    await collect();
    const after = await visitRow();
    expect(after.pageviewCount).toBe(before.pageviewCount);
    expect(after.customEventCount).toBe(before.customEventCount);
    expect(await db.select().from(pageviews)).toHaveLength(1);
    expect(await db.select().from(events)).toHaveLength(1);
  });

  it("lands both batches when two collects race on one session", async () => {
    const now = Date.now();
    await Promise.all([
      collect({
        pageviews: [{ id: "a", url: "https://shop.example.com/a", occurredAt: now - 2000 }],
        events: [{ id: "ea", name: "a", occurredAt: now - 2000 }],
      }),
      collect({
        pageviews: [{ id: "b", url: "https://shop.example.com/b", occurredAt: now - 1000 }],
        events: [{ id: "eb", name: "b", occurredAt: now - 1000 }],
      }),
    ]);
    const visit = await visitRow();
    expect(visit.pageviewCount).toBe(2);
    expect(visit.customEventCount).toBe(2);
    expect((await db.select().from(pageviews)).map((row) => row.clientId).sort()).toEqual(["a", "b"]);
    expect((await db.select().from(events)).map((row) => row.clientId).sort()).toEqual(["ea", "eb"]);
    expect(visit.exitPath).toBe("/b");
  });

  it("records a pageleave duration without counting another pageview", async () => {
    await collect();
    await collect({
      pageviews: [{ id: "pv1", url: "https://shop.example.com/pricing", durationMs: 4200 }],
      events: [],
    });
    const visit = await visitRow();
    expect(visit.pageviewCount).toBe(1);
    expect(visit.customEventCount).toBe(1);
    expect((await db.select().from(pageviews))[0].durationMs).toBe(4200);
  });

  it("advances exit and last seen but keeps the first entry", async () => {
    const now = Date.now();
    await collect();
    const first = await visitRow();
    await collect({
      pageviews: [{ id: "pv2", url: "https://shop.example.com/checkout", occurredAt: now }],
      events: [],
    });
    const visit = await visitRow();
    expect(visit.pageviewCount).toBe(2);
    expect(visit.entryPath).toBe("/pricing");
    expect(visit.exitPath).toBe("/checkout");
    expect(visit.lastSeenAt.getTime()).toBeGreaterThan(first.lastSeenAt.getTime());
  });

  it("fills attribution, visitor key and device only when missing", async () => {
    project = { ...project, identityMode: "cookieless" };
    await collect({ visitorKey: "client-visitor", country: "PL" });
    const first = await visitRow();
    expect(first.visitorKey).toBe("client-visitor");
    expect(first.country).toBe("PL");

    await collect({
      visitorKey: "different-visitor",
      country: "DE",
      pageviews: [{ id: "pv2", url: "https://other.example.com/x" }],
      events: [],
    });
    const second = await visitRow();
    expect(second.visitorKey).toBe("client-visitor");
    expect(second.country).toBe("PL");
    expect(second.channel).toBe("email");
  });

  it("derives a daily visitor key when the client doesn't send one and a secret exists", async () => {
    await collect({ visitorKey: null, visitorHashSecret: "secret" });
    const visit = await visitRow();
    expect(visit.visitorKey).toMatch(/^[0-9a-f]{64}$/);
    expect(visit.visitorKey).not.toContain("203.0.113.5");
  });

  it("marks bots and unions event tags", async () => {
    const botUa = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
    await collect({
      userAgent: botUa,
      events: [{ id: "ev1", name: "cta_click", tags: ["checkout", "paid"] }],
    });
    const visit = await visitRow();
    expect(visit.isBot).toBe(true);
    expect(visit.tags.sort()).toEqual(["checkout", "paid"]);
  });
});
