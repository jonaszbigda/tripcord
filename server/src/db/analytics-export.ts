import { sql } from "drizzle-orm";
import type { Database } from "./client";

export interface ExportedAnalyticsRow {
  type: "visit" | "pageview" | "event" | "capture";
  [key: string]: unknown;
}

const PAGE = 500;

async function* pageviews(db: Database, projectId: string): AsyncGenerator<ExportedAnalyticsRow> {
  let after: { at: string; id: string } | undefined;
  for (;;) {
    const cursor = after
      ? sql`AND (pv.occurred_at, pv.id) > (${after.at}::timestamp, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<Record<string, unknown>>(sql`
      SELECT pv.id, pv.session_id AS "sessionId", pv.client_id AS "clientId", pv.visitor_key AS "visitorKey",
        pv.path, pv.url, pv.title, pv.referrer, pv.referrer_host AS "referrerHost",
        pv.channel, pv.source, pv.medium, pv.campaign, pv.device_type AS "deviceType",
        pv.browser, pv.os, pv.country, pv.language, pv.duration_ms AS "durationMs", pv.is_bot AS "isBot",
        to_char(pv.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
        to_char(pv.received_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "receivedAt",
        to_char(pv.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "_at"
      FROM pageviews pv
      WHERE pv.project_id = ${projectId} ${cursor}
      ORDER BY pv.occurred_at ASC, pv.id ASC
      LIMIT ${PAGE}
    `);
    for (const row of result.rows) {
      const at = String(row._at);
      yield { ...row, type: "pageview", _at: undefined } as ExportedAnalyticsRow;
      after = { at, id: String(row.id) };
    }
    if (result.rows.length < PAGE) return;
  }
}

async function* events(db: Database, projectId: string): AsyncGenerator<ExportedAnalyticsRow> {
  let after: { at: string; id: string } | undefined;
  for (;;) {
    const cursor = after
      ? sql`AND (e.occurred_at, e.id) > (${after.at}::timestamp, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<Record<string, unknown>>(sql`
      SELECT e.id, e.session_id AS "sessionId", e.client_id AS "clientId", e.name, e.type, e.data, e.source, e.tags,
        to_char(e.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
        to_char(e.received_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "receivedAt",
        to_char(e.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "_at"
      FROM events e
      WHERE e.project_id = ${projectId} ${cursor}
      ORDER BY e.occurred_at ASC, e.id ASC
      LIMIT ${PAGE}
    `);
    for (const row of result.rows) {
      const at = String(row._at);
      yield { ...row, type: "event", _at: undefined } as ExportedAnalyticsRow;
      after = { at, id: String(row.id) };
    }
    if (result.rows.length < PAGE) return;
  }
}

async function* visits(db: Database, projectId: string): AsyncGenerator<ExportedAnalyticsRow> {
  let after: { at: string; id: string } | undefined;
  for (;;) {
    const cursor = after
      ? sql`AND (v.started_at, v.id) > (${after.at}::timestamp, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<Record<string, unknown>>(sql`
      SELECT v.id, v.session_id AS "sessionId", v.visitor_key AS "visitorKey",
        v.entry_path AS "entryPath", v.exit_path AS "exitPath", v.entry_url AS "entryUrl",
        v.pageview_count AS "pageviewCount", v.custom_event_count AS "customEventCount",
        v.capture_count AS "captureCount", v.duration_ms AS "durationMs",
        v.channel, v.source, v.referrer_host AS "referrerHost", v.device_type AS "deviceType",
        v.browser, v.os, v.country, v.is_bot AS "isBot",
        to_char(v.started_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "startedAt",
        to_char(v.last_seen_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "lastSeenAt",
        to_char(v.started_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "_at"
      FROM visits v
      WHERE v.project_id = ${projectId} ${cursor}
      ORDER BY v.started_at ASC, v.id ASC
      LIMIT ${PAGE}
    `);
    for (const row of result.rows) {
      const at = String(row._at);
      yield { ...row, type: "visit", _at: undefined } as ExportedAnalyticsRow;
      after = { at, id: String(row.id) };
    }
    if (result.rows.length < PAGE) return;
  }
}

async function* captures(db: Database, projectId: string): AsyncGenerator<ExportedAnalyticsRow> {
  let after: { at: string; id: string } | undefined;
  for (;;) {
    const cursor = after
      ? sql`AND (c.received_at, c.id) > (${after.at}::timestamp, ${after.id}::uuid)`
      : sql``;
    const result = await db.execute<Record<string, unknown>>(sql`
      SELECT c.id, c.session_id AS "sessionId", c.reason_type AS "reasonType", c.reason, c.meta, c.tags,
        to_char(c.occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
        to_char(c.received_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "receivedAt",
        to_char(c.received_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "_at"
      FROM captures c
      WHERE c.project_id = ${projectId} ${cursor}
      ORDER BY c.received_at ASC, c.id ASC
      LIMIT ${PAGE}
    `);
    for (const row of result.rows) {
      const at = String(row._at);
      yield { ...row, type: "capture", _at: undefined } as ExportedAnalyticsRow;
      after = { at, id: String(row.id) };
    }
    if (result.rows.length < PAGE) return;
  }
}

/** Every analytics fact, oldest first within each type, streamed in batches. */
export async function* exportRows(db: Database, projectId: string): AsyncGenerator<ExportedAnalyticsRow> {
  yield* visits(db, projectId);
  yield* pageviews(db, projectId);
  yield* events(db, projectId);
  yield* captures(db, projectId);
}
