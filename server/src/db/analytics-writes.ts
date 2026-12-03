import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./client";
import { events as analyticsEvents, pageviews, visits, type Project } from "./schema";
import { parseTraffic, type Traffic } from "../analytics/referrer";
import { parseUserAgent } from "../analytics/user-agent";
import { referrerHost, sanitizePageUrl, sanitizeReferrer } from "../analytics/url";
import { dailyVisitorKey } from "../analytics/visitor-key";

export interface CollectPageview {
  id: string;
  url: string;
  title?: string;
  referrer?: string | null;
  occurredAt?: number;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export interface CollectEvent {
  id: string;
  name: string;
  data?: Record<string, unknown>;
  occurredAt?: number;
  type?: "custom" | "trace";
  tags?: string[];
}

export interface CollectContext {
  screen?: string;
  language?: string;
  timezone?: string;
}

export interface CollectInput {
  project: Project;
  sessionId: string;
  visitorKey?: string | null;
  pageviews?: CollectPageview[];
  events?: CollectEvent[];
  context?: CollectContext;
  /** Used only for the cookieless HMAC; never stored. */
  ip: string;
  userAgent: string | undefined;
  visitorHashSecret?: string;
  country?: string | null;
}

export interface CollectResult {
  visitId: string;
  sessionId: string;
  pageviews: number;
  events: number;
}

interface PreparedPageview {
  clientId: string;
  path: string;
  url: string;
  title: string | null;
  referrer: string | null;
  referrerHost: string | null;
  occurredAt: Date;
  durationMs: number | null;
  meta: Record<string, unknown>;
}

interface PreparedEvent {
  clientId: string;
  name: string;
  data: Record<string, unknown>;
  occurredAt: Date;
  type: string;
  tags: string[];
}

const DEFAULT_KEEP_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
] as const;

function clampTime(value: number | undefined, retentionDays: number): Date {
  const now = Date.now();
  if (value === undefined || !Number.isFinite(value)) {
    return new Date(now);
  }
  const earliest = now - retentionDays * 24 * 60 * 60 * 1000;
  return new Date(Math.min(now, Math.max(earliest, value)));
}

function mergeTags(values: string[][]): string[] {
  return [...new Set(values.flat())].filter((tag) => tag.length > 0).slice(0, 50);
}

/**
 * Records a collect batch in one transaction. Client ids make retries
 * idempotent, and locking the visit row makes concurrent batches for the same
 * session serialize instead of losing updates.
 */
export async function recordCollect(db: Database, input: CollectInput): Promise<CollectResult> {
  const { project, sessionId, userAgent } = input;
  const device = parseUserAgent(userAgent);
  const visitorKey =
    input.visitorKey && input.visitorKey.length > 0
      ? input.visitorKey
      : input.visitorHashSecret
        ? dailyVisitorKey({
            secret: input.visitorHashSecret,
            projectId: project.id,
            ip: input.ip,
            userAgent: userAgent ?? "",
          })
        : null;

  const preparedPageviews: PreparedPageview[] = (input.pageviews ?? []).map((pageview) => {
    const sanitized = sanitizePageUrl(pageview.url, DEFAULT_KEEP_PARAMS);
    return {
      clientId: pageview.id,
      path: sanitized?.path ?? "/",
      url: sanitized?.url ?? "",
      title: pageview.title?.slice(0, 300) ?? null,
      referrer: sanitizeReferrer(pageview.referrer),
      referrerHost: referrerHost(pageview.referrer),
      occurredAt: clampTime(pageview.occurredAt, project.retentionDays),
      durationMs: pageview.durationMs === undefined ? null : Math.max(0, Math.round(pageview.durationMs)),
      meta: pageview.meta ?? {},
    };
  });
  const preparedEvents: PreparedEvent[] = (input.events ?? []).map((event) => ({
    clientId: event.id,
    name: event.name.slice(0, 200),
    data: event.data ?? {},
    occurredAt: clampTime(event.occurredAt, project.retentionDays),
    type: event.type === "trace" ? "trace" : "custom",
    tags: mergeTags([event.tags ?? []]),
  }));

  const allTimes = [...preparedPageviews, ...preparedEvents].map((row) => row.occurredAt.getTime());
  const startedAt = new Date(allTimes.length > 0 ? Math.min(...allTimes) : Date.now());
  const lastSeenAt = new Date(allTimes.length > 0 ? Math.max(...allTimes) : Date.now());

  const firstPageview = [...preparedPageviews].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())[0];
  const lastPageview = [...preparedPageviews].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()).at(-1);
  let traffic: Traffic | null = null;
  if (firstPageview) {
    const siteHost = (() => {
      try {
        return new URL(firstPageview.url).hostname;
      } catch {
        return "";
      }
    })();
    traffic = parseTraffic({ pageUrl: firstPageview.url, referrer: firstPageview.referrer, siteHost });
  }
  const language = input.context?.language?.slice(0, 20) ?? null;

  return db.transaction(async (tx) => {
    await tx
      .insert(visits)
      .values({
        projectId: project.id,
        sessionId,
        visitorKey,
        startedAt,
        lastSeenAt,
        entryPath: firstPageview?.path ?? null,
        exitPath: lastPageview?.path ?? null,
        entryUrl: firstPageview?.url ?? null,
        channel: traffic?.channel ?? null,
        source: traffic?.source ?? null,
        medium: traffic?.medium ?? null,
        campaign: traffic?.campaign ?? null,
        term: traffic?.term ?? null,
        content: traffic?.content ?? null,
        referrer: traffic?.referrer ?? null,
        referrerHost: traffic?.referrerHost ?? null,
        deviceType: device.deviceType,
        browser: device.browser,
        os: device.os,
        country: input.country ?? null,
        language,
        userAgent: userAgent ?? null,
        isBot: device.isBot,
        meta: input.context ?? {},
        pendingEvents: [],
        timeline: [],
      })
      .onConflictDoNothing();

    const [visit] = await tx
      .select()
      .from(visits)
      .where(and(eq(visits.projectId, project.id), eq(visits.sessionId, sessionId)))
      .for("update");
    if (!visit) {
      throw new Error("visit disappeared during collect");
    }

    let insertedPageviews = 0;
    if (preparedPageviews.length > 0) {
      const inserted = await tx
        .insert(pageviews)
        .values(
          preparedPageviews.map((pageview) => ({
            projectId: project.id,
            visitId: visit.id,
            sessionId,
            clientId: pageview.clientId,
            visitorKey,
            path: pageview.path,
            url: pageview.url,
            title: pageview.title,
            referrer: pageview.referrer,
            referrerHost: pageview.referrerHost,
            channel: traffic?.channel ?? null,
            source: traffic?.source ?? null,
            medium: traffic?.medium ?? null,
            campaign: traffic?.campaign ?? null,
            term: traffic?.term ?? null,
            content: traffic?.content ?? null,
            deviceType: device.deviceType,
            browser: device.browser,
            os: device.os,
            country: input.country ?? null,
            language,
            occurredAt: pageview.occurredAt,
            durationMs: pageview.durationMs,
            isBot: device.isBot,
            meta: pageview.meta,
          }))
        )
        .onConflictDoNothing({ target: [pageviews.projectId, pageviews.clientId] })
        .returning({ clientId: pageviews.clientId });
      insertedPageviews = inserted.length;

      // A pageleave reuses the pageview's id: fill in the duration without
      // counting the pageview a second time.
      for (const pageview of preparedPageviews) {
        if (pageview.durationMs !== null) {
          await tx
            .update(pageviews)
            .set({ durationMs: pageview.durationMs })
            .where(and(eq(pageviews.projectId, project.id), eq(pageviews.clientId, pageview.clientId)));
        }
      }
    }

    let insertedEvents = 0;
    if (preparedEvents.length > 0) {
      const inserted = await tx
        .insert(analyticsEvents)
        .values(
          preparedEvents.map((event) => ({
            projectId: project.id,
            visitId: visit.id,
            sessionId,
            clientId: event.clientId,
            name: event.name,
            data: event.data,
            occurredAt: event.occurredAt,
            type: event.type,
            tags: event.tags,
            source: "browser",
          }))
        )
        .onConflictDoNothing({ target: [analyticsEvents.projectId, analyticsEvents.clientId] })
        .returning({ clientId: analyticsEvents.clientId });
      insertedEvents = inserted.length;
    }

    const tags = mergeTags([visit.tags, ...preparedEvents.map((event) => event.tags)]);
    const finalLastSeen = lastSeenAt.getTime() > visit.lastSeenAt.getTime() ? lastSeenAt : visit.lastSeenAt;
    const finalStarted = startedAt.getTime() < visit.startedAt.getTime() ? startedAt : visit.startedAt;

    await tx
      .update(visits)
      .set({
        startedAt: finalStarted,
        lastSeenAt: finalLastSeen,
        entryPath: sql`coalesce(${visits.entryPath}, ${firstPageview?.path ?? null})`,
        exitPath: lastPageview?.path ?? visit.exitPath,
        entryUrl: sql`coalesce(${visits.entryUrl}, ${firstPageview?.url ?? null})`,
        pageviewCount: sql`${visits.pageviewCount} + ${insertedPageviews}`,
        customEventCount: sql`${visits.customEventCount} + ${insertedEvents}`,
        durationMs: sql`greatest(0, round(extract(epoch FROM (${isoLiteral(finalLastSeen)}::timestamp - ${isoLiteral(finalStarted)}::timestamp)) * 1000))::int`,
        visitorKey: sql`coalesce(${visits.visitorKey}, ${visitorKey})`,
        channel: sql`coalesce(${visits.channel}, ${traffic?.channel ?? null})`,
        source: sql`coalesce(${visits.source}, ${traffic?.source ?? null})`,
        medium: sql`coalesce(${visits.medium}, ${traffic?.medium ?? null})`,
        campaign: sql`coalesce(${visits.campaign}, ${traffic?.campaign ?? null})`,
        term: sql`coalesce(${visits.term}, ${traffic?.term ?? null})`,
        content: sql`coalesce(${visits.content}, ${traffic?.content ?? null})`,
        referrer: sql`coalesce(${visits.referrer}, ${traffic?.referrer ?? null})`,
        referrerHost: sql`coalesce(${visits.referrerHost}, ${traffic?.referrerHost ?? null})`,
        deviceType: sql`coalesce(${visits.deviceType}, ${device.deviceType})`,
        browser: sql`coalesce(${visits.browser}, ${device.browser})`,
        os: sql`coalesce(${visits.os}, ${device.os})`,
        country: sql`coalesce(${visits.country}, ${input.country ?? null})`,
        language: sql`coalesce(${visits.language}, ${language})`,
        userAgent: sql`coalesce(${visits.userAgent}, ${userAgent ?? null})`,
        isBot: sql`${visits.isBot} OR ${device.isBot}`,
        tags,
        meta: sql`${visits.meta} || ${JSON.stringify(input.context ?? {})}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(eq(visits.id, visit.id));

    return { visitId: visit.id, sessionId, pageviews: insertedPageviews, events: insertedEvents };
  });
}

/** A timestamp literal Postgres compares consistently with `timestamp` columns. */
function isoLiteral(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}
