import { and, eq, sql } from "drizzle-orm";
import type { TimelineEvent, TimelineMeta, TimelineReason } from "@tripcord/js";
import type { Database } from "./client";
import { captures, events as analyticsEvents, pageviews, visits, type Project } from "./schema";
import { mergeEvents } from "./event-hash";
import { parseUserAgent } from "../analytics/user-agent";
import { sanitizePageUrl } from "../analytics/url";

/** The most events one session's timeline keeps; past it the oldest are dropped. */
export const MAX_SESSION_EVENTS = 500;

/**
 * Appends events to a session's staging buffer, creating the session if needed.
 * Nothing becomes visible until a capture bakes it. A missing `source` defaults
 * to `"server"`, since this is the path a backend's events take.
 */
export async function stageEvents(
  db: Database,
  projectId: string,
  sessionId: string,
  events: TimelineEvent[]
): Promise<number> {
  const incoming = events.map((event) => ({ ...event, source: event.source ?? "server" })).slice(-MAX_SESSION_EVENTS);
  // The combined buffer is trimmed to the newest MAX_SESSION_EVENTS in the same
  // statement, so a client that stages without ever capturing can't grow a
  // session's jsonb without bound (the cap isn't only applied at bake).
  const combined = sql`(${visits.pendingEvents} || ${JSON.stringify(incoming)}::jsonb)`;
  const trimmed = sql`(
    SELECT coalesce(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
    FROM (
      SELECT elem, ord
      FROM jsonb_array_elements(${combined}) WITH ORDINALITY AS t(elem, ord)
      ORDER BY ord DESC
      LIMIT ${MAX_SESSION_EVENTS}
    ) newest
  )`;
  await db
    .insert(visits)
    .values({ projectId, sessionId, pendingEvents: incoming })
    .onConflictDoUpdate({
      target: [visits.projectId, visits.sessionId],
      set: {
        // `||` concatenates the arrays; one statement, so a concurrent stage
        // can't read-modify-write the buffer and lose the other's event.
        pendingEvents: trimmed,
        lastSeenAt: sql`now()`,
        updatedAt: sql`now()`,
      },
    });
  return incoming.length;
}

/** Creates an empty visit if one doesn't exist. For the id-mint endpoint. */
export async function ensureVisit(db: Database, projectId: string, sessionId: string): Promise<void> {
  await db.insert(visits).values({ projectId, sessionId }).onConflictDoNothing();
}

export interface BakeCaptureInput {
  sessionId: string;
  reason: TimelineReason;
  /** Events the caller is sending with the capture (e.g. the browser's buffer). */
  events: TimelineEvent[];
  meta: TimelineMeta;
  tags: string[];
  occurredAt: Date;
  visitorKey?: string | null;
  country?: string | null;
}

export interface BakedCapture {
  id: string;
  eventCount: number;
}

/**
 * Records a capture and bakes the session: drains the staged events, merges them
 * with the session's baked events and the capture's own events, dedupes, sorts,
 * caps, and writes the result. One transaction, so a concurrent capture can't
 * lose a staged event.
 */
export async function bakeCapture(db: Database, project: Project, input: BakeCaptureInput): Promise<BakedCapture> {
  const projectId = project.id;
  const device = parseUserAgent(input.meta.userAgent);
  const entry = sanitizePageUrl(input.meta.url, []);
  const eventTimes = input.events
    .map((event) => event.timestamp)
    .filter((timestamp) => Number.isFinite(timestamp));
  const startedAt = new Date(
    Math.min(input.occurredAt.getTime(), ...eventTimes.map((timestamp) => Math.min(Date.now(), timestamp)))
  );
  return db.transaction(async (tx) => {
    await tx
      .insert(visits)
      .values({
        projectId,
        sessionId: input.sessionId,
        visitorKey: input.visitorKey ?? null,
        startedAt,
        lastSeenAt: sql`now()`,
        entryPath: entry?.path ?? null,
        entryUrl: entry?.url ?? input.meta.url,
        deviceType: device.deviceType,
        browser: device.browser,
        os: device.os,
        country: input.country ?? null,
        userAgent: input.meta.userAgent,
        isBot: device.isBot,
        tags: input.tags,
      })
      .onConflictDoNothing();

    // Lock and read the current events first: Postgres `UPDATE ... RETURNING`
    // returns the *new* row, so draining in the same statement would hand back
    // the empty buffer, not what was staged. The row lock holds a concurrent
    // stage until the update below, so its event lands for the next bake.
    const [row] = await tx
      .select({ pendingEvents: visits.pendingEvents, timeline: visits.timeline, tags: visits.tags })
      .from(visits)
      .where(and(eq(visits.projectId, projectId), eq(visits.sessionId, input.sessionId)))
      .for("update");
    // The row can vanish between the INSERT and the lock (concurrent project
    // deletion, or the staging sweep). Treat it as an empty session.
    const current = row ?? { pendingEvents: [] as TimelineEvent[], timeline: [] as TimelineEvent[], tags: [] as string[] };
    const [visitRow] = await tx
      .select({ id: visits.id })
      .from(visits)
      .where(and(eq(visits.projectId, projectId), eq(visits.sessionId, input.sessionId)));
    const visitId = visitRow?.id;

    const merged = mergeEvents(
      [current.timeline as TimelineEvent[], current.pendingEvents as TimelineEvent[], input.events],
      MAX_SESSION_EVENTS
    );
    const analyticsRows = project.analyticsEnabled
      ? input.events
          .filter((event) => event.type === "custom" && event.id !== undefined)
          .map((event) => ({
            projectId,
            visitId: visitId as string,
            sessionId: input.sessionId,
            clientId: event.id as string,
            name: event.name.slice(0, 200),
            data: event.data ?? {},
            occurredAt: new Date(Math.min(Date.now(), event.timestamp)),
            type: "custom",
            source: event.source ?? "browser",
            tags: input.tags,
          }))
      : [];
    const insertedAnalytics =
      analyticsRows.length === 0
        ? []
        : await tx
            .insert(analyticsEvents)
            .values(analyticsRows)
            .onConflictDoNothing({ target: [analyticsEvents.projectId, analyticsEvents.clientId] })
            .returning({ id: analyticsEvents.id });

    await tx
      .update(visits)
      .set({
        pendingEvents: sql`'[]'::jsonb`,
        timeline: merged,
        lastSeenAt: sql`now()`,
        updatedAt: sql`now()`,
        captureCount: sql`${visits.captureCount} + 1`,
        customEventCount: sql`${visits.customEventCount} + ${insertedAnalytics.length}`,
        startedAt: sql`least(${visits.startedAt}, ${startedAt})`,
        entryPath: sql`coalesce(${visits.entryPath}, ${entry?.path ?? null})`,
        entryUrl: sql`coalesce(${visits.entryUrl}, ${input.meta.url})`,
        visitorKey: sql`coalesce(${visits.visitorKey}, ${input.visitorKey ?? null})`,
        deviceType: sql`coalesce(${visits.deviceType}, ${device.deviceType})`,
        browser: sql`coalesce(${visits.browser}, ${device.browser})`,
        os: sql`coalesce(${visits.os}, ${device.os})`,
        country: sql`coalesce(${visits.country}, ${input.country ?? null})`,
        userAgent: sql`coalesce(${visits.userAgent}, ${input.meta.userAgent})`,
        isBot: sql`${visits.isBot} OR ${device.isBot}`,
        tags: [...new Set([...current.tags, ...input.tags])],
      })
      .where(and(eq(visits.projectId, projectId), eq(visits.sessionId, input.sessionId)));

    const [capture] = await tx
      .insert(captures)
      .values({
        projectId,
        sessionId: input.sessionId,
        reasonType: input.reason.type,
        reason: input.reason,
        meta: input.meta,
        tags: input.tags,
        occurredAt: input.occurredAt,
      })
      .returning({ id: captures.id });

    return { id: capture.id, eventCount: merged.length };
  });
}

/**
 * Drops visits that only ever staged events and went quiet past the staging
 * window, then clears the staging buffer of older visits that still have facts.
 * Captures survive either way: they reference a session id, not the row.
 */
export async function pruneStagedVisits(db: Database, stagingTtlMs: number): Promise<number> {
  // Compare against the database clock: the columns are `timestamp` and the
  // session's time zone decides what now() writes, so a JS Date could be off.
  const cutoff = sql`(now() - make_interval(secs => ${stagingTtlMs / 1000}))::timestamp`;
  const deleted = await db.execute<{ id: string }>(sql`
    DELETE FROM ${visits} v
    WHERE v.updated_at < ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM ${pageviews} p WHERE p.visit_id = v.id)
      AND NOT EXISTS (SELECT 1 FROM ${analyticsEvents} e WHERE e.visit_id = v.id)
      AND NOT EXISTS (
        SELECT 1 FROM ${captures} c
        WHERE c.project_id = v.project_id AND c.session_id = v.session_id
      )
    RETURNING v.id
  `);
  await db.execute(sql`
    UPDATE ${visits}
    SET pending_events = '[]'::jsonb
    WHERE updated_at < ${cutoff} AND pending_events <> '[]'::jsonb
  `);
  return deleted.rowCount ?? 0;
}
