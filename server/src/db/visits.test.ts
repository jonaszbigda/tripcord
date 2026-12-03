import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import type { TimelineEvent, TimelineMeta } from "@tripcord/js";
import { createTestProject, getTestDb, insertTestEvent, insertTestVisit, resetDb } from "../../test/db";
import type { Database } from "./client";
import { captures, events as eventsTable, projects, visits, type Project, type Visit } from "./schema";
import {
  bakeCapture,
  ensureVisit,
  MAX_SESSION_EVENTS,
  pruneStagedVisits,
  stageEvents,
} from "./visits";

const HOUR = 60 * 60 * 1000;

const event = (over: Partial<TimelineEvent> = {}): TimelineEvent => ({
  timestamp: 1,
  type: "custom",
  name: "step",
  ...over,
});

const meta = (): TimelineMeta => ({ url: "https://shop.example.com/checkout", userAgent: "test-agent", capturedAt: 1 });

async function sessionRow(db: Database, projectId: string, sessionId: string): Promise<Visit | undefined> {
  const [row] = await db
    .select()
    .from(visits)
    .where(and(eq(visits.projectId, projectId), eq(visits.sessionId, sessionId)));
  return row;
}

const bake = (db: Database, project: Project, sessionId: string, events: TimelineEvent[] = []) =>
  bakeCapture(db, project, {
    sessionId,
    reason: { type: "manual", name: "boom" },
    events,
    meta: meta(),
    tags: [],
    occurredAt: new Date(),
  });

describe("timeline-session service", () => {
  let db: Database;
  let project: Project;
  let projectId: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    project = (await createTestProject(db)).project;
    projectId = project.id;
  });

  it("stages without baking", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "a", timestamp: 1 })]);
    const row = await sessionRow(db, projectId, "s1");
    expect(row).toMatchObject({ timeline: [] });
    expect(row?.pendingEvents).toHaveLength(1);
  });

  it("defaults a staged event's source to server", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "a" })]);
    const row = await sessionRow(db, projectId, "s1");
    expect((row?.pendingEvents as TimelineEvent[])[0].source).toBe("server");
  });

  it("appends to the staging buffer across calls", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "a", timestamp: 1 })]);
    await stageEvents(db, projectId, "s1", [event({ id: "b", timestamp: 2 })]);
    const row = await sessionRow(db, projectId, "s1");
    expect((row?.pendingEvents as TimelineEvent[]).map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("bakes staged + payload events, deduped and sorted, and clears the buffer", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "staged", timestamp: 0 })]);
    const { eventCount } = await bake(db, project, "s1", [event({ id: "payload", timestamp: 1 })]);

    expect(eventCount).toBe(2);
    const row = await sessionRow(db, projectId, "s1");
    expect((row?.timeline as TimelineEvent[]).map((e) => e.id)).toEqual(["staged", "payload"]);
    expect(row?.pendingEvents).toEqual([]);
  });

  it("records a capture with the reason, meta, tags and occurred time", async () => {
    const occurredAt = new Date();
    await bakeCapture(db, project, {
      sessionId: "s1",
      reason: { type: "error", name: "TypeError", message: "boom" },
      events: [],
      meta: meta(),
      tags: ["checkout"],
      occurredAt,
    });
    const [capture] = await db.select().from(captures).where(eq(captures.sessionId, "s1"));
    expect(capture).toMatchObject({
      projectId,
      reasonType: "error",
      reason: { type: "error", name: "TypeError", message: "boom" },
      tags: ["checkout"],
    });
    expect(capture.occurredAt.getTime()).toBe(occurredAt.getTime());
  });

  it("two captures in one session don't duplicate the browser buffer", async () => {
    const buffer = [event({ id: "a", timestamp: 1 }), event({ id: "b", timestamp: 2 })];
    await bake(db, project, "s1", buffer);
    await bake(db, project, "s1", buffer);
    expect((await sessionRow(db, projectId, "s1"))?.timeline).toHaveLength(2);
  });

  it("dedupes content-identical events that have no id", async () => {
    const buffer = [event({ timestamp: 1, name: "same" })];
    await bake(db, project, "s1", buffer);
    await bake(db, project, "s1", buffer);
    expect((await sessionRow(db, projectId, "s1"))?.timeline).toHaveLength(1);
  });

  it("keeps staging per project for the same session id", async () => {
    const otherId = (await createTestProject(db, "other")).project.id;
    await stageEvents(db, projectId, "s1", [event({ id: "a" })]);
    await stageEvents(db, otherId, "s1", [event({ id: "b" })]);
    expect((await sessionRow(db, projectId, "s1"))?.pendingEvents).toHaveLength(1);
    expect((await sessionRow(db, otherId, "s1"))?.pendingEvents).toHaveLength(1);
  });

  it("caps a session's timeline at MAX_SESSION_EVENTS, dropping the oldest", async () => {
    const events = Array.from({ length: MAX_SESSION_EVENTS + 2 }, (_, i) =>
      event({ id: `e${i}`, timestamp: i })
    );
    const { eventCount } = await bake(db, project, "s1", events);
    expect(eventCount).toBe(MAX_SESSION_EVENTS);
    const baked = (await sessionRow(db, projectId, "s1"))?.timeline as TimelineEvent[];
    expect(baked).toHaveLength(MAX_SESSION_EVENTS);
    expect(baked[0].id).toBe("e2");
    expect(baked[baked.length - 1].id).toBe(`e${MAX_SESSION_EVENTS + 1}`);
  });

  it("keeps an idle captured visit and its capture", async () => {
    await bake(db, project, "s1");
    await db
      .update(visits)
      .set({ updatedAt: new Date(Date.now() - 2 * HOUR) })
      .where(eq(visits.sessionId, "s1"));

    expect(await pruneStagedVisits(db, HOUR)).toBe(0);
    expect(await sessionRow(db, projectId, "s1")).toBeDefined();
    expect(await db.select().from(captures).where(eq(captures.sessionId, "s1"))).toHaveLength(1);
  });

  it("keeps a recently updated session", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "a" })]);
    expect(await pruneStagedVisits(db, HOUR)).toBe(0);
    expect(await sessionRow(db, projectId, "s1")).toBeDefined();
  });

  it("ensureVisit creates an empty session idempotently", async () => {
    await ensureVisit(db, projectId, "s1");
    await ensureVisit(db, projectId, "s1");
    const rows = await db.select().from(visits).where(eq(visits.sessionId, "s1"));
    expect(rows).toHaveLength(1);
    expect(rows[0].timeline).toEqual([]);
  });

  it("bounds the staging buffer to MAX_SESSION_EVENTS, keeping the newest", async () => {
    const full = Array.from({ length: MAX_SESSION_EVENTS }, (_, i) => event({ id: `a${i}`, timestamp: i }));
    await stageEvents(db, projectId, "s1", full);
    await stageEvents(db, projectId, "s1", [event({ id: "newest", timestamp: 10_000 })]);

    const pending = (await sessionRow(db, projectId, "s1"))?.pendingEvents as TimelineEvent[];
    expect(pending).toHaveLength(MAX_SESSION_EVENTS);
    expect(pending[pending.length - 1].id).toBe("newest");
    expect(pending.some((e) => e.id === "a0")).toBe(false);
  });

  it("loses no staged event when a stage races a bake", async () => {
    await stageEvents(db, projectId, "s1", [event({ id: "a", timestamp: 1 })]);

    await Promise.all([
      bake(db, project, "s1", [event({ id: "b", timestamp: 2 })]),
      stageEvents(db, projectId, "s1", [event({ id: "c", timestamp: 3 })]),
    ]);
    // Drain whatever the race left staged, then assert the union with no dupes.
    await bake(db, project, "s1");

    const ids = ((await sessionRow(db, projectId, "s1"))?.timeline as TimelineEvent[]).map((e) => e.id).sort();
    expect(ids).toEqual(["a", "b", "c"]);
  });
});

describe("capture analytics integration", () => {
  let db: Database;
  let project: Project;
  let projectId: string;

  beforeEach(async () => {
    db = getTestDb();
    await resetDb(db);
    project = (await createTestProject(db)).project;
    projectId = project.id;
  });

  it("inserts custom capture events into analytics events when enabled", async () => {
    await bakeCapture(db, project, {
      sessionId: "s1",
      reason: { type: "manual" },
      events: [
        { id: "custom-1", timestamp: 1, type: "custom", name: "cta_click" },
        { id: "error-1", timestamp: 2, type: "error", name: "TypeError" },
      ],
      meta: meta(),
      tags: ["checkout"],
      occurredAt: new Date(),
    });
    const rows = await db.select().from(eventsTable);
    expect(rows.map((row) => row.clientId)).toEqual(["custom-1"]);
    const [visit] = await db.select().from(visits).where(eq(visits.sessionId, "s1"));
    expect(visit.customEventCount).toBe(1);
    expect(visit.captureCount).toBe(1);
  });

  it("does not duplicate an event already collected with the same id", async () => {
    const visit = await insertTestVisit(db, projectId, { sessionId: "s1" });
    await insertTestEvent(db, projectId, visit.id, { sessionId: "s1", clientId: "shared", name: "cta_click" });
    await bakeCapture(db, project, {
      sessionId: "s1",
      reason: { type: "manual" },
      events: [{ id: "shared", timestamp: 1, type: "custom", name: "cta_click" }],
      meta: meta(),
      tags: [],
      occurredAt: new Date(),
    });
    expect(await db.select().from(eventsTable)).toHaveLength(1);
  });

  it("writes no analytics events when analytics is disabled", async () => {
    await db.update(projects).set({ analyticsEnabled: false }).where(eq(projects.id, projectId));
    const [disabled] = await db.select().from(projects).where(eq(projects.id, projectId));
    await bakeCapture(db, disabled, {
      sessionId: "s1",
      reason: { type: "manual" },
      events: [{ id: "custom-1", timestamp: 1, type: "custom", name: "cta_click" }],
      meta: meta(),
      tags: [],
      occurredAt: new Date(),
    });
    expect(await db.select().from(eventsTable)).toEqual([]);
  });
});
