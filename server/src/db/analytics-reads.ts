import { and, asc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { TimelineEvent } from "@tripcord/js";
import type { Database } from "./client";
import { captures, visits, type Project } from "./schema";
import { intervalFor, previousRange, RANGES, type Range } from "../lib/time";

export interface AnalyticsFilters {
  range: Range;
  timezone: string;
  path?: string;
  channel?: string;
  source?: string;
  country?: string;
  device?: string;
  browser?: string;
  os?: string;
  event?: string;
  bots?: "exclude" | "include" | "only";
  includeBots?: boolean;
}

export interface AnalyticsMeta {
  range: string;
  timezone: string;
  interval: "hour" | "day";
  identityMode: "cookieless" | "persistent";
  uniqueVisitorsAreDaily: boolean;
  includeBots: boolean;
}

export interface AnalyticsTotals {
  pageviews: number;
  visitors: number;
  sessions: number;
  events: number;
  captures: number;
  bounceRate: number;
  avgDurationMs: number;
}

export interface AnalyticsOverview {
  meta: AnalyticsMeta;
  totals: AnalyticsTotals;
  previous?: AnalyticsTotals;
  series: Array<{ start: string; pageviews: number; visitors: number; sessions: number }>;
}

export interface PageRow {
  path: string;
  pageviews: number;
  visitors: number;
  entries: number;
  exits: number;
  bounceRate: number;
  avgDurationMs: number;
}

export interface SourceRow {
  channel: string;
  source: string | null;
  referrerHost: string | null;
  campaign: string | null;
  visitors: number;
  sessions: number;
  pageviews: number;
}

export interface AudienceReport {
  devices: Array<{ name: string; visitors: number; pageviews: number }>;
  browsers: Array<{ name: string; visitors: number; pageviews: number }>;
  os: Array<{ name: string; visitors: number; pageviews: number }>;
  countries: Array<{ name: string; visitors: number; pageviews: number }>;
  languages: Array<{ name: string; visitors: number; pageviews: number }>;
}

export interface EventRow {
  name: string;
  count: number;
  uniqueSessions: number;
  lastSeen: string;
}

export interface VisitRow {
  sessionId: string;
  visitId: string;
  startedAt: string;
  lastSeenAt: string;
  durationMs: number;
  entryPath: string | null;
  exitPath: string | null;
  pageviewCount: number;
  customEventCount: number;
  captureCount: number;
  channel: string | null;
  source: string | null;
  referrerHost: string | null;
  deviceType: string | null;
  browser: string | null;
  os: string | null;
  country: string | null;
  isBot: boolean;
  isBounce: boolean;
  visitorKey: string | null;
}

export interface VisitDetail {
  visit: VisitRow;
  pageviews: Array<{
    id: string;
    path: string;
    url: string;
    title: string | null;
    referrer: string | null;
    occurredAt: string;
    durationMs: number | null;
  }>;
  events: Array<{ id: string; name: string; data: unknown; type: string; occurredAt: string }>;
  captures: Array<{
    id: string;
    reasonType: string;
    reason: unknown;
    meta: unknown;
    tags: string[];
    occurredAt: string;
    receivedAt: string;
  }>;
  timeline: TimelineEvent[];
}

export interface RealtimeReport {
  activeVisitors: number;
  pageviews: number;
  paths: Array<{ path: string; visitors: number }>;
}

export interface VisitPage {
  sessions: VisitRow[];
  nextCursor: string | null;
}

function isoTimestamp(value: AnyColumn | SQL): SQL<string> {
  return sql<string>`to_char(${value}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function botMode(filters: AnalyticsFilters): "exclude" | "include" | "only" {
  if (filters.bots !== undefined) return filters.bots;
  return filters.includeBots ? "include" : "exclude";
}

function botCondition(column: string, filters: AnalyticsFilters): SQL | undefined {
  const mode = botMode(filters);
  if (mode === "include") return undefined;
  return sql.raw(`${column} = ${mode === "only" ? "true" : "false"}`);
}

/** Static, quoted alias/column fragments; values always go through bindings. */
function col(alias: string, column: string): string {
  return `${alias}.${column}`;
}

function pageviewConditions(projectId: string, filters: AnalyticsFilters, offset = 0): SQL[] {
  const start = (expr: number) =>
    sql.raw(`(now() AT TIME ZONE 'UTC') - ('${RANGES[filters.range]}'::interval * ${expr + 1})`);
  const end =
    offset === 0
      ? sql`(now() AT TIME ZONE 'UTC')`
      : sql.raw(`(now() AT TIME ZONE 'UTC') - '${RANGES[filters.range]}'::interval`);
  const conditions: SQL[] = [
    sql`${sql.raw(col("pv", "project_id"))} = ${projectId}`,
    sql`${sql.raw(col("pv", "occurred_at"))} >= ${start(offset)}`,
    sql`${sql.raw(col("pv", "occurred_at"))} < ${end}`,
  ];
  const bots = botCondition(col("pv", "is_bot"), filters);
  if (bots) conditions.push(sql`${bots}`);
  if (filters.path !== undefined) conditions.push(sql`${sql.raw(col("pv", "path"))} = ${filters.path}`);
  if (filters.channel !== undefined) conditions.push(sql`${sql.raw(col("pv", "channel"))} = ${filters.channel}`);
  if (filters.source !== undefined) conditions.push(sql`${sql.raw(col("pv", "source"))} = ${filters.source}`);
  if (filters.country !== undefined) conditions.push(sql`${sql.raw(col("pv", "country"))} = ${filters.country}`);
  if (filters.device !== undefined) conditions.push(sql`${sql.raw(col("pv", "device_type"))} = ${filters.device}`);
  if (filters.browser !== undefined) conditions.push(sql`${sql.raw(col("pv", "browser"))} = ${filters.browser}`);
  if (filters.os !== undefined) conditions.push(sql`${sql.raw(col("pv", "os"))} = ${filters.os}`);
  if (filters.event !== undefined) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM ${sql.raw("events")} e2
      WHERE e2.project_id = ${sql.raw(col("pv", "project_id"))}
        AND e2.session_id = ${sql.raw(col("pv", "session_id"))}
        AND e2.name = ${filters.event}
    )`);
  }
  return conditions;
}

function visitConditions(projectId: string, filters: AnalyticsFilters, offset = 0): SQL[] {
  const start = sql.raw(
    `(now() AT TIME ZONE 'UTC') - ('${RANGES[filters.range]}'::interval * ${offset + 1})`
  );
  const end =
    offset === 0
      ? sql`(now() AT TIME ZONE 'UTC')`
      : sql.raw(`(now() AT TIME ZONE 'UTC') - '${RANGES[filters.range]}'::interval`);
  const conditions: SQL[] = [
    sql`${sql.raw(col("v", "project_id"))} = ${projectId}`,
    sql`${sql.raw(col("v", "started_at"))} >= ${start}`,
    sql`${sql.raw(col("v", "started_at"))} < ${end}`,
  ];
  const bots = botCondition(col("v", "is_bot"), filters);
  if (bots) conditions.push(sql`${bots}`);
  if (filters.channel !== undefined) conditions.push(sql`${sql.raw(col("v", "channel"))} = ${filters.channel}`);
  if (filters.source !== undefined) conditions.push(sql`${sql.raw(col("v", "source"))} = ${filters.source}`);
  if (filters.country !== undefined) conditions.push(sql`${sql.raw(col("v", "country"))} = ${filters.country}`);
  if (filters.device !== undefined) conditions.push(sql`${sql.raw(col("v", "device_type"))} = ${filters.device}`);
  if (filters.browser !== undefined) conditions.push(sql`${sql.raw(col("v", "browser"))} = ${filters.browser}`);
  if (filters.os !== undefined) conditions.push(sql`${sql.raw(col("v", "os"))} = ${filters.os}`);
  if (filters.path !== undefined) {
    conditions.push(
      sql`(${sql.raw(col("v", "entry_path"))} = ${filters.path} OR ${sql.raw(col("v", "exit_path"))} = ${filters.path}
        OR EXISTS (SELECT 1 FROM pageviews p2 WHERE p2.visit_id = ${sql.raw(col("v", "id"))} AND p2.path = ${filters.path}))`
    );
  }
  if (filters.event !== undefined) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM events e2 WHERE e2.visit_id = ${sql.raw(col("v", "id"))} AND e2.name = ${filters.event})`
    );
  }
  return conditions;
}

function where(conditions: SQL[]): SQL {
  return sql.join(
    conditions.map((condition) => sql`(${condition})`),
    sql` AND `
  );
}

function meta(filters: AnalyticsFilters, project: Project): AnalyticsMeta {
  const identityMode = project.identityMode === "persistent" ? "persistent" : "cookieless";
  return {
    range: filters.range,
    timezone: filters.timezone,
    interval: intervalFor(filters.range),
    identityMode,
    uniqueVisitorsAreDaily: identityMode === "cookieless",
    includeBots: botMode(filters) !== "exclude",
  };
}

const NULL_VISITOR = sql`coalesce(pv.visitor_key, pv.session_id)`;

async function totalsAt(
  db: Database,
  projectId: string,
  filters: AnalyticsFilters,
  offset: number
): Promise<AnalyticsTotals> {
  const pvWhere = where(pageviewConditions(projectId, filters, offset));
  const vWhere = where(visitConditions(projectId, filters, offset));
  const result = await db.execute<{
    pageviews: number;
    visitors: number;
    sessions: number;
    events: number;
    captures: number;
    bounce_rate: number;
    avg_duration_ms: number;
  }>(sql`
    SELECT
      (SELECT count(*)::int FROM pageviews pv WHERE ${pvWhere}) AS pageviews,
      (SELECT count(DISTINCT ${NULL_VISITOR})::int FROM pageviews pv WHERE ${pvWhere}) AS visitors,
      (SELECT count(*)::int FROM visits v WHERE ${vWhere}) AS sessions,
      (SELECT count(*)::int FROM events e
        JOIN visits v ON v.id = e.visit_id
        WHERE ${vWhere} AND e.occurred_at >= (now() AT TIME ZONE 'UTC') - ('${sql.raw(RANGES[filters.range])}'::interval * ${offset + 1})
      ) AS events,
      (SELECT count(*)::int FROM captures c
        WHERE c.project_id = ${projectId}
          AND c.received_at >= (now() AT TIME ZONE 'UTC') - ('${sql.raw(RANGES[filters.range])}'::interval * ${offset + 1})
      ) AS captures,
      coalesce((
        SELECT count(*) FILTER (WHERE v.pageview_count = 1 AND v.custom_event_count = 0 AND v.capture_count = 0)::float8
          / nullif(count(*), 0)
        FROM visits v WHERE ${vWhere}
      ), 0) AS bounce_rate,
      coalesce((
        SELECT avg(extract(epoch FROM (v.last_seen_at - v.started_at)) * 1000)::float8
        FROM visits v WHERE ${vWhere}
      ), 0) AS avg_duration_ms
  `);
  const row = result.rows[0];
  return {
    pageviews: row.pageviews,
    visitors: row.visitors,
    sessions: row.sessions,
    events: row.events,
    captures: row.captures,
    bounceRate: row.bounce_rate,
    avgDurationMs: row.avg_duration_ms,
  };
}

async function seriesFor(
  db: Database,
  projectId: string,
  filters: AnalyticsFilters
): Promise<AnalyticsOverview["series"]> {
  const unit = intervalFor(filters.range);
  const pvWhere = where(pageviewConditions(projectId, filters));
  const vWhere = where(visitConditions(projectId, filters));
  const result = await db.execute<{ start: string; pageviews: number; visitors: number; sessions: number }>(sql`
    WITH series AS (
      SELECT generate_series(
        date_trunc(${unit}::text, (now() AT TIME ZONE ${filters.timezone}::text) - '${sql.raw(RANGES[filters.range])}'::interval),
        date_trunc(${unit}::text, now() AT TIME ZONE ${filters.timezone}::text),
        ${`1 ${unit}`}::interval
      ) AS bucket
    ),
    pv AS (
      SELECT date_trunc(${unit}::text, (pv.occurred_at AT TIME ZONE 'UTC') AT TIME ZONE ${filters.timezone}::text) AS bucket,
             count(*)::int AS pageviews,
             count(DISTINCT ${NULL_VISITOR})::int AS visitors
      FROM pageviews pv WHERE ${pvWhere}
      GROUP BY 1
    ),
    vs AS (
      SELECT date_trunc(${unit}::text, (v.started_at AT TIME ZONE 'UTC') AT TIME ZONE ${filters.timezone}::text) AS bucket,
             count(*)::int AS sessions
      FROM visits v WHERE ${vWhere}
      GROUP BY 1
    )
    SELECT
      ${isoTimestamp(sql`series.bucket`)} AS start,
      coalesce(pv.pageviews, 0)::int AS pageviews,
      coalesce(pv.visitors, 0)::int AS visitors,
      coalesce(vs.sessions, 0)::int AS sessions
    FROM series
    LEFT JOIN pv ON pv.bucket = series.bucket
    LEFT JOIN vs ON vs.bucket = series.bucket
    ORDER BY series.bucket
  `);
  // `series.bucket` is a wall-clock timestamp in the requested zone; rendering
  // it with an explicit zone marker keeps the contract unambiguous.
  return result.rows.map((row) => ({ ...row, start: `${row.start.slice(0, 19)}Z` }));
}

export async function getOverview(
  db: Database,
  project: Project,
  filters: AnalyticsFilters,
  compare = false
): Promise<AnalyticsOverview> {
  const [totals, series] = await Promise.all([
    totalsAt(db, project.id, filters, 0),
    seriesFor(db, project.id, filters),
  ]);
  const overview: AnalyticsOverview = { meta: meta(filters, project), totals, series };
  if (compare) {
    overview.previous = await totalsAt(db, project.id, filters, 1);
  }
  return overview;
}

export async function getTimeseries(
  db: Database,
  project: Project,
  filters: AnalyticsFilters
): Promise<{ meta: AnalyticsMeta; series: AnalyticsOverview["series"] }> {
  return { meta: meta(filters, project), series: await seriesFor(db, project.id, filters) };
}

export async function getPages(
  db: Database,
  project: Project,
  filters: AnalyticsFilters,
  limit = 20
): Promise<{ meta: AnalyticsMeta; pages: PageRow[] }> {
  const pvWhere = where(pageviewConditions(project.id, filters));
  const vWhere = where(visitConditions(project.id, filters));
  const result = await db.execute<{
    path: string;
    pageviews: number;
    visitors: number;
    entries: number;
    exits: number;
    bounce_rate: number;
    avg_duration_ms: number;
  }>(sql`
    WITH pv AS (
      SELECT pv.path,
             count(*)::int AS pageviews,
             count(DISTINCT ${NULL_VISITOR})::int AS visitors
      FROM pageviews pv
      WHERE ${pvWhere}
      GROUP BY pv.path
    ),
    v AS (SELECT v.* FROM visits v WHERE ${vWhere})
    SELECT pv.path, pv.pageviews, pv.visitors,
      (SELECT count(*)::int FROM v WHERE v.entry_path = pv.path) AS entries,
      (SELECT count(*)::int FROM v WHERE v.exit_path = pv.path) AS exits,
      coalesce((SELECT count(*) FILTER (WHERE v.pageview_count = 1 AND v.custom_event_count = 0 AND v.capture_count = 0)::float8
        / nullif(count(*), 0) FROM v WHERE v.entry_path = pv.path), 0) AS bounce_rate,
      coalesce((SELECT avg(extract(epoch FROM (v.last_seen_at - v.started_at)) * 1000)::float8
        FROM v WHERE v.entry_path = pv.path), 0) AS avg_duration_ms
    FROM pv
    ORDER BY pv.pageviews DESC, pv.path ASC
    LIMIT ${limit}
  `);
  return {
    meta: meta(filters, project),
    pages: result.rows.map((row) => ({
      path: row.path,
      pageviews: row.pageviews,
      visitors: row.visitors,
      entries: row.entries,
      exits: row.exits,
      bounceRate: row.bounce_rate,
      avgDurationMs: row.avg_duration_ms,
    })),
  };
}

export async function getSources(
  db: Database,
  project: Project,
  filters: AnalyticsFilters
): Promise<{ meta: AnalyticsMeta; sources: SourceRow[] }> {
  const vWhere = where(visitConditions(project.id, filters));
  const result = await db.execute<SourceRow & Record<string, unknown>>(sql`
    SELECT
      coalesce(v.channel, 'unknown') AS channel,
      v.source,
      v.referrer_host AS "referrerHost",
      v.campaign,
      count(DISTINCT coalesce(v.visitor_key, v.session_id))::int AS visitors,
      count(*)::int AS sessions,
      coalesce(sum(v.pageview_count), 0)::int AS pageviews
    FROM visits v
    WHERE ${vWhere}
    GROUP BY 1, 2, 3, 4
    ORDER BY visitors DESC, sessions DESC
    LIMIT 50
  `);
  return { meta: meta(filters, project), sources: result.rows };
}

export async function getAudience(
  db: Database,
  project: Project,
  filters: AnalyticsFilters
): Promise<AudienceReport & { meta: AnalyticsMeta }> {
  const vWhere = where(visitConditions(project.id, filters));
  const groups = async (column: string, fallback: string) => {
    const result = await db.execute<{ name: string; visitors: number; pageviews: number }>(sql`
      SELECT coalesce(v.${sql.raw(column)}, ${fallback}) AS name,
             count(DISTINCT coalesce(v.visitor_key, v.session_id))::int AS visitors,
             coalesce(sum(v.pageview_count), 0)::int AS pageviews
      FROM visits v
      WHERE ${vWhere}
      GROUP BY 1
      ORDER BY visitors DESC
      LIMIT 20
    `);
    return result.rows;
  };
  const [devices, browsers, os, countries, languages] = await Promise.all([
    groups("device_type", "unknown"),
    groups("browser", "Other"),
    groups("os", "Other"),
    groups("country", "unknown"),
    groups("language", "unknown"),
  ]);
  return { meta: meta(filters, project), devices, browsers, os, countries, languages };
}

export async function getEvents(
  db: Database,
  project: Project,
  filters: AnalyticsFilters,
  limit = 20
): Promise<{ meta: AnalyticsMeta; events: EventRow[] }> {
  const vWhere = where(visitConditions(project.id, filters));
  const nameFilter = filters.event === undefined ? sql`` : sql`AND e.name = ${filters.event}`;
  const result = await db.execute<EventRow & Record<string, unknown>>(sql`
    SELECT e.name,
           count(*)::int AS count,
           count(DISTINCT e.session_id)::int AS "uniqueSessions",
           ${isoTimestamp(sql`max(e.occurred_at)`)} AS "lastSeen"
    FROM events e
    JOIN visits v ON v.id = e.visit_id
    WHERE ${vWhere}
      AND e.occurred_at >= (now() AT TIME ZONE 'UTC') - '${sql.raw(RANGES[filters.range])}'::interval
      ${nameFilter}
    GROUP BY e.name
    ORDER BY count DESC, e.name ASC
    LIMIT ${limit}
  `);
  return { meta: meta(filters, project), events: result.rows };
}

export function isBounce(visit: Pick<VisitRow, "pageviewCount" | "customEventCount" | "captureCount">): boolean {
  return visit.pageviewCount === 1 && visit.customEventCount === 0 && visit.captureCount === 0;
}

export interface VisitCursor {
  lastSeenAt: string;
  sessionId: string;
}

export function encodeVisitCursor(cursor: VisitCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeVisitCursor(value: string): VisitCursor | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    return typeof parsed.lastSeenAt === "string" && typeof parsed.sessionId === "string" && parsed.sessionId.length > 0
      ? { lastSeenAt: parsed.lastSeenAt, sessionId: parsed.sessionId }
      : undefined;
  } catch {
    return undefined;
  }
}

export async function listVisits(
  db: Database,
  project: Project,
  filters: AnalyticsFilters,
  page: { cursor?: VisitCursor; limit: number }
): Promise<VisitPage & { meta: AnalyticsMeta }> {
  const conditions = visitConditions(project.id, filters);
  if (page.cursor) {
    conditions.push(
      sql`(${sql.raw("v.last_seen_at")}, ${sql.raw("v.session_id")}) < (${page.cursor.lastSeenAt}::timestamp, ${page.cursor.sessionId})`
    );
  }
  const result = await db.execute<{
    sessionId: string;
    visitId: string;
    startedAt: string;
    lastSeenAt: string;
    durationMs: number;
    entryPath: string | null;
    exitPath: string | null;
    pageviewCount: number;
    customEventCount: number;
    captureCount: number;
    channel: string | null;
    source: string | null;
    referrerHost: string | null;
    deviceType: string | null;
    browser: string | null;
    os: string | null;
    country: string | null;
    isBot: boolean;
    visitorKey: string | null;
  }>(sql`
    SELECT v.session_id AS "sessionId", v.id AS "visitId",
      ${isoTimestamp(sql`v.started_at`)} AS "startedAt",
      ${isoTimestamp(sql`v.last_seen_at`)} AS "lastSeenAt",
      coalesce(v.duration_ms, extract(epoch FROM (v.last_seen_at - v.started_at)) * 1000)::int AS "durationMs",
      v.entry_path AS "entryPath", v.exit_path AS "exitPath",
      v.pageview_count AS "pageviewCount", v.custom_event_count AS "customEventCount",
      v.capture_count AS "captureCount",
      v.channel, v.source, v.referrer_host AS "referrerHost",
      v.device_type AS "deviceType", v.browser, v.os, v.country, v.is_bot AS "isBot",
      v.visitor_key AS "visitorKey"
    FROM visits v
    WHERE ${where(conditions)}
    ORDER BY v.last_seen_at DESC, v.session_id DESC
    LIMIT ${page.limit + 1}
  `);
  const hasMore = result.rows.length > page.limit;
  const rows = hasMore ? result.rows.slice(0, page.limit) : result.rows;
  const sessions: VisitRow[] = rows.map((row) => ({ ...row, isBounce: isBounce(row) }));
  const last = sessions[sessions.length - 1];
  return {
    meta: meta(filters, project),
    sessions,
    nextCursor: hasMore && last ? encodeVisitCursor({ lastSeenAt: last.lastSeenAt, sessionId: last.sessionId }) : null,
  };
}

export async function getVisit(
  db: Database,
  project: Project,
  sessionId: string
): Promise<VisitDetail | undefined> {
  const [visit] = await db
    .select()
    .from(visits)
    .where(and(eq(visits.projectId, project.id), eq(visits.sessionId, sessionId)))
    .limit(1);
  if (!visit) {
    return undefined;
  }
  const pageviewRows = await db.execute<VisitDetail["pageviews"][number]>(sql`
    SELECT pv.id, pv.path, pv.url, pv.title, pv.referrer,
           ${isoTimestamp(sql`pv.occurred_at`)} AS "occurredAt", pv.duration_ms AS "durationMs"
    FROM pageviews pv
    WHERE pv.project_id = ${project.id} AND pv.session_id = ${sessionId}
    ORDER BY pv.occurred_at ASC, pv.id ASC
  `);
  const eventRows = await db.execute<VisitDetail["events"][number]>(sql`
    SELECT e.id, e.name, e.data, e.type, ${isoTimestamp(sql`e.occurred_at`)} AS "occurredAt"
    FROM events e
    WHERE e.project_id = ${project.id} AND e.session_id = ${sessionId}
    ORDER BY e.occurred_at ASC, e.id ASC
  `);
  const captureRows = await db
    .select({
      id: captures.id,
      reasonType: captures.reasonType,
      reason: captures.reason,
      meta: captures.meta,
      tags: captures.tags,
      occurredAt: isoTimestamp(captures.occurredAt),
      receivedAt: isoTimestamp(captures.receivedAt),
    })
    .from(captures)
    .where(and(eq(captures.projectId, project.id), eq(captures.sessionId, sessionId)))
    .orderBy(asc(captures.receivedAt), asc(captures.id));

  const row: VisitRow = {
    sessionId: visit.sessionId,
    visitId: visit.id,
    startedAt: visit.startedAt.toISOString(),
    lastSeenAt: visit.lastSeenAt.toISOString(),
    durationMs:
      visit.durationMs ??
      Math.round((visit.lastSeenAt.getTime() - visit.startedAt.getTime())),
    entryPath: visit.entryPath,
    exitPath: visit.exitPath,
    pageviewCount: visit.pageviewCount,
    customEventCount: visit.customEventCount,
    captureCount: visit.captureCount,
    channel: visit.channel,
    source: visit.source,
    referrerHost: visit.referrerHost,
    deviceType: visit.deviceType,
    browser: visit.browser,
    os: visit.os,
    country: visit.country,
    isBot: visit.isBot,
    isBounce: false,
    visitorKey: visit.visitorKey,
  };
  row.isBounce = isBounce(row);
  return {
    visit: row,
    pageviews: pageviewRows.rows,
    events: eventRows.rows,
    captures: captureRows,
    timeline: (visit.timeline as TimelineEvent[] | undefined) ?? [],
  };
}

export async function getRealtime(
  db: Database,
  project: Project,
  filters: AnalyticsFilters
): Promise<RealtimeReport & { meta: AnalyticsMeta }> {
  const conditions: SQL[] = [
    sql`pv.project_id = ${project.id}`,
    sql`pv.occurred_at >= (now() AT TIME ZONE 'UTC') - interval '5 minutes'`,
  ];
  const bots = botCondition("pv.is_bot", filters);
  if (bots) conditions.push(sql`${bots}`);
  const result = await db.execute<{ active_visitors: number; pageviews: number }>(sql`
    SELECT count(DISTINCT ${NULL_VISITOR})::int AS active_visitors, count(*)::int AS pageviews
    FROM pageviews pv
    WHERE ${where(conditions)}
  `);
  const paths = await db.execute<{ path: string; visitors: number }>(sql`
    SELECT pv.path, count(DISTINCT ${NULL_VISITOR})::int AS visitors
    FROM pageviews pv
    WHERE ${where(conditions)}
    GROUP BY pv.path
    ORDER BY visitors DESC, pv.path ASC
    LIMIT 5
  `);
  return {
    meta: meta({ ...filters, range: filters.range }, project),
    activeVisitors: result.rows[0]?.active_visitors ?? 0,
    pageviews: result.rows[0]?.pageviews ?? 0,
    paths: paths.rows,
  };
}

/** Exposed for tests and the export route: the window a range covers. */
export function analyticsWindow(range: Range, now: Date = new Date()): { start: Date; end: Date } {
  return previousRange(range, now);
}
