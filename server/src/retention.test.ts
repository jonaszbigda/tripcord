import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import type { TimelineMeta } from "@tripcord/js";
import { createTestProject, getTestDb, resetDb, createTestUser, insertTestEvent, insertTestPageview, insertTestVisit } from "../test/db";
import { captures, events, pageviews, projects, visits, users } from "./db/schema";
import { bakeCapture } from "./db/visits";
import { cleanupOldCaptures, runCleanup } from "./retention";
import { findUserById } from "./db/users";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const meta = (): TimelineMeta => ({ url: "https://example.com", userAgent: "test", capturedAt: 1 });

describe("cleanupOldCaptures", () => {
  beforeEach(async () => {
    await resetDb(getTestDb());
  });

  it("deletes captures older than a project's retention override and keeps recent ones", async () => {
    const db = getTestDb();
    const { project } = await createTestProject(db);
    await db.update(projects).set({ retentionDays: 30 }).where(eq(projects.id, project.id));

    const old = new Date(Date.now() - 40 * DAY);
    const recent = new Date(Date.now() - 1 * DAY);

    await db.insert(captures).values([
      { projectId: project.id, sessionId: "old-session", reasonType: "manual", reason: { type: "manual" }, meta: meta(), occurredAt: old, receivedAt: old },
      { projectId: project.id, sessionId: "recent-session", reasonType: "manual", reason: { type: "manual" }, meta: meta(), occurredAt: recent, receivedAt: recent },
    ]);

    expect(await cleanupOldCaptures(db, 90)).toBe(1);
    const remaining = await db.select().from(captures);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].sessionId).toBe("recent-session");
  });

  it("uses the project override even when it is longer than the deployment default", async () => {
    const db = getTestDb();
    const { project } = await createTestProject(db);
    await db.update(projects).set({ retentionDays: 365 }).where(eq(projects.id, project.id));
    const old = new Date(Date.now() - 40 * DAY);
    await db.insert(captures).values({ projectId: project.id, sessionId: "s", reasonType: "manual", reason: { type: "manual" }, meta: meta(), occurredAt: old, receivedAt: old });

    expect(await cleanupOldCaptures(db, 30)).toBe(0);
    expect(await db.select().from(captures)).toHaveLength(1);
  });
});

describe("runCleanup", () => {
  beforeEach(async () => {
    await resetDb(getTestDb());
  });

  async function staleUnverifiedUser() {
    const db = getTestDb();
    const user = await createTestUser(db, { emailVerified: false });
    await db.update(users).set({ createdAt: new Date(Date.now() - 8 * DAY) }).where(eq(users.id, user.id));
    return user;
  }

  it("prunes staged-only visits and leaves captured and recent ones alone", async () => {
    const db = getTestDb();
    const { project } = await createTestProject(db);
    await bakeCapture(db, project.id, { sessionId: "captured", reason: { type: "manual" }, events: [], meta: meta(), tags: [], occurredAt: new Date() });
    await insertTestVisit(db, project.id, { sessionId: "staged-only" });
    await insertTestVisit(db, project.id, { sessionId: "recent" });
    await db
      .update(visits)
      .set({ updatedAt: new Date(Date.now() - 2 * HOUR), pendingEvents: [{ timestamp: 1, type: "custom", name: "x" }] })
      .where(eq(visits.sessionId, "captured"));
    await db.update(visits).set({ updatedAt: new Date(Date.now() - 2 * HOUR) }).where(eq(visits.sessionId, "staged-only"));

    await runCleanup(db, 30, false, HOUR);

    const sessions = await db.select().from(visits);
    expect(sessions.map((s) => s.sessionId).sort()).toEqual(["captured", "recent"]);
    const captured = sessions.find((s) => s.sessionId === "captured");
    expect(captured?.pendingEvents).toEqual([]);
    // The capture survives its visit.
    expect(await db.select().from(captures)).toHaveLength(1);
  });

  it("deletes pageviews and events before their visit", async () => {
    const db = getTestDb();
    const { project } = await createTestProject(db);
    await db.update(projects).set({ retentionDays: 30 }).where(eq(projects.id, project.id));
    const old = new Date(Date.now() - 40 * DAY);
    const visit = await insertTestVisit(db, project.id, { sessionId: "old", startedAt: old, lastSeenAt: old });
    await insertTestPageview(db, project.id, visit.id, { sessionId: "old", occurredAt: old });
    await insertTestEvent(db, project.id, visit.id, { sessionId: "old", occurredAt: old });

    await runCleanup(db, 90, false, HOUR);

    expect(await db.select().from(pageviews)).toEqual([]);
    expect(await db.select().from(events)).toEqual([]);
    expect(await db.select().from(visits)).toEqual([]);
  });

  it("deletes stale unverified accounts while verification is active", async () => {
    const user = await staleUnverifiedUser();
    await runCleanup(getTestDb(), 30, true, HOUR);
    expect(await findUserById(getTestDb(), user.id)).toBeUndefined();
  });

  it("still deletes them when another step fails, then reports the failure", async () => {
    const user = await staleUnverifiedUser();
    // NaN makes an invalid interval, so every retention step rejects.
    const error = await runCleanup(getTestDb(), NaN, true, HOUR).catch((reason: unknown) => reason);
    expect(await findUserById(getTestDb(), user.id)).toBeUndefined();
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors.length).toBeGreaterThanOrEqual(1);
  });

  it("keeps them when verification is off", async () => {
    const user = await staleUnverifiedUser();
    await runCleanup(getTestDb(), 30, false, HOUR);
    expect(await findUserById(getTestDb(), user.id)).toBeDefined();
  });
});
