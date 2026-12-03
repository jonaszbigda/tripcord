import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestProject, getTestDb, resetDb } from "../../test/db";
import { buildTestApp, call, TEST_ORIGIN } from "../../test/http";
import { events, pageviews, projects, visits, type Project } from "../db/schema";

describe("POST /v1/collect", () => {
  let db: ReturnType<typeof getTestDb>;
  let project: Project;
  let key: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    const created = await createTestProject(db);
    project = created.project;
    key = created.key;
  });

  function body(over: Record<string, unknown> = {}) {
    return {
      sessionId: "session-1",
      pageviews: [{ id: "pv1", url: "https://shop.example.com/pricing", title: "Pricing" }],
      events: [{ id: "ev1", name: "cta_click", data: { label: "hero" } }],
      ...over,
    };
  }

  it("requires a valid project key", async () => {
    const app = await buildTestApp(db);
    expect((await call(app, "POST", "/v1/collect", { body: body() })).statusCode).toBe(401);
    expect(
      (await call(app, "POST", "/v1/collect", { body: body(), headers: { "x-tripcord-key": "nope" } })).statusCode
    ).toBe(401);
  });

  it("returns 403 when analytics is disabled", async () => {
    await db.update(projects).set({ analyticsEnabled: false }).where(eq(projects.id, project.id));
    const app = await buildTestApp(db);
    const response = await call(app, "POST", "/v1/collect", {
      body: body(),
      headers: { "x-tripcord-key": key },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Analytics is disabled for this project" });
  });

  it("enforces allowed origins but allows server-to-server requests without one", async () => {
    await db
      .update(projects)
      .set({ allowedOrigins: ["https://shop.example.com"] })
      .where(eq(projects.id, project.id));
    const app = await buildTestApp(db);

    const blocked = await call(app, "POST", "/v1/collect", {
      body: body(),
      headers: { "x-tripcord-key": key, origin: "https://evil.example" },
    });
    expect(blocked.statusCode).toBe(403);

    const allowed = await call(app, "POST", "/v1/collect", {
      body: body(),
      headers: { "x-tripcord-key": key, origin: "https://shop.example.com" },
    });
    expect(allowed.statusCode).toBe(202);

    const noOrigin = await app.inject({
      method: "POST",
      url: "/v1/collect",
      headers: { "x-tripcord-key": key },
      payload: body({ sessionId: "s2" }),
    });
    expect(noOrigin.statusCode).toBe(202);
  });

  it("records a batch and returns 202", async () => {
    const app = await buildTestApp(db);
    const response = await call(app, "POST", "/v1/collect", {
      body: body(),
      headers: { "x-tripcord-key": key, origin: "https://shop.example.com" },
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({
      sessionId: "session-1",
      accepted: { pageviews: 1, events: 1 },
    });
    expect(await db.select().from(visits)).toHaveLength(1);
    expect(await db.select().from(pageviews)).toHaveLength(1);
    expect(await db.select().from(events)).toHaveLength(1);
  });

  it("is idempotent at the route level", async () => {
    const app = await buildTestApp(db);
    for (let i = 0; i < 2; i += 1) {
      const response = await call(app, "POST", "/v1/collect", {
        body: body(),
        headers: { "x-tripcord-key": key },
      });
      expect(response.statusCode).toBe(202);
    }
    expect(await db.select().from(pageviews)).toHaveLength(1);
    expect(await db.select().from(events)).toHaveLength(1);
    const [visit] = await db.select().from(visits);
    expect(visit.pageviewCount).toBe(1);
    expect(visit.customEventCount).toBe(1);
  });

  it("rejects unknown fields and missing batches", async () => {
    const app = await buildTestApp(db);
    const unknown = await call(app, "POST", "/v1/collect", {
      body: body({ extra: true }),
      headers: { "x-tripcord-key": key },
    });
    expect(unknown.statusCode).toBe(400);
    const empty = await call(app, "POST", "/v1/collect", {
      body: { sessionId: "s" },
      headers: { "x-tripcord-key": key },
    });
    expect(empty.statusCode).toBe(400);
    const badId = await call(app, "POST", "/v1/collect", {
      body: body({ pageviews: [{ id: "bad id", url: "https://x.test/" }] }),
      headers: { "x-tripcord-key": key },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("uses the analytics rate limit, not the reprostep limit", async () => {
    const app = await buildTestApp(db, { analyticsRateLimitMax: 1, rateLimitMax: 100 });
    const first = await call(app, "POST", "/v1/collect", {
      body: body(),
      headers: { "x-tripcord-key": key },
    });
    const second = await call(app, "POST", "/v1/collect", {
      body: body({ sessionId: "s2", pageviews: [{ id: "pv2", url: "https://x.test/" }] }),
      headers: { "x-tripcord-key": key },
    });
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(429);
  });

  it("keeps the reprostep rate limit independent", async () => {
    const app = await buildTestApp(db, { analyticsRateLimitMax: 1, rateLimitMax: 1 });
    await call(app, "POST", "/v1/collect", { body: body(), headers: { "x-tripcord-key": key } });
    const timeline = await call(app, "POST", "/v1/timeline", {
      body: {
        sessionId: "s",
        reason: { type: "manual" },
        events: [],
        meta: { url: "https://x.test/", userAgent: "ua", capturedAt: Date.now() },
      },
      headers: { "x-tripcord-key": key, origin: TEST_ORIGIN },
    });
    expect(timeline.statusCode).toBe(201);
  });
});
