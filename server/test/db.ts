import { inject } from "vitest";
import { sql } from "drizzle-orm";
import { createDb, type Database } from "../src/db/client";
import {
  apiKeys,
  captures,
  emailVerifications,
  events,
  invites,
  memberships,
  orgs,
  pageviews,
  passwordResets,
  projects,
  serviceTokens,
  sessions,
  visits,
  users,
  type AnalyticsEvent,
  type Org,
  type Pageview,
  type User,
  type Visit,
} from "../src/db/schema";
import { createProject, type CreatedProject } from "../src/db/projects";
import { createOrg } from "../src/db/orgs";
import { hashPassword } from "../src/auth/password";
import { insertUser } from "../src/db/users";
import { createSession } from "../src/db/sessions";

// One pool per test file: Vitest isolates each file's module graph, so this is
// reset between files, and the connections close when the file's worker exits.
let testDb: Database | undefined;

export function getTestDb(): Database {
  testDb ??= createDb(inject("databaseUrl"));
  return testDb;
}

// Deletes in foreign-key order: children before the rows they reference.
export async function resetDb(db: Database): Promise<void> {
  await db.delete(pageviews);
  await db.delete(events);
  await db.delete(captures);
  await db.delete(visits);
  await db.delete(serviceTokens);
  await db.delete(apiKeys);
  await db.delete(projects);
  await db.delete(invites);
  await db.delete(passwordResets);
  await db.delete(emailVerifications);
  await db.delete(sessions);
  await db.delete(memberships);
  await db.delete(orgs);
  await db.delete(users);
}

export async function createTestOrg(db: Database, name = "Acme"): Promise<Org> {
  return createOrg(db, name);
}

export async function createTestProject(db: Database, name = "acme", orgId?: string): Promise<CreatedProject> {
  return createProject(db, orgId ?? (await createTestOrg(db)).id, name);
}

let rowSeq = 0;

// Bare user row with no password. Task 3 adds createTestUser, the one tests
// normally use.
export async function createTestUserRow(db: Database): Promise<User> {
  rowSeq += 1;
  const [user] = await db
    .insert(users)
    .values({ email: `row${rowSeq}@example.com`, name: `Row ${rowSeq}` })
    .returning();
  return user;
}

let userSeq = 0;

export interface TestUserOptions {
  email?: string;
  name?: string;
  /** Hashed with real scrypt (~100ms) — only pass one when the test logs in with it. */
  password?: string;
  githubId?: string;
  /** Default true: most tests are about something else, and the gate is only on with SIGNUP=open and a mailer. */
  emailVerified?: boolean;
}

export async function createTestUser(db: Database, options: TestUserOptions = {}): Promise<User> {
  userSeq += 1;
  return insertUser(db, {
    email: options.email ?? `user${userSeq}@example.com`,
    name: options.name ?? `User ${userSeq}`,
    passwordHash: options.password === undefined ? null : await hashPassword(options.password),
    githubId: options.githubId ?? null,
    emailVerifiedAt: options.emailVerified === false ? null : new Date(),
  });
}

/** A Cookie header value holding a fresh session for the user. */
export async function sessionCookie(db: Database, userId: string): Promise<string> {
  const { token } = await createSession(db, userId);
  // Must match SESSION_COOKIE in src/auth/http.ts.
  return `tripcord_session=${token}`;
}

export interface TestCaptureOptions {
  sessionId?: string;
  reason?: { type: "error" | "unhandledrejection" | "manual"; name?: string; message?: string };
  tags?: string[];
  events?: unknown[];
  url?: string;
  /** UTC timestamp text as Postgres prints `timestamp`, e.g. from pgTimestampAgo(). Default: now. */
  receivedAt?: string;
}

/**
 * Bakes a capture into a session's timeline directly (bypassing ingest) and
 * returns the capture id. The session's events are replaced with `events`, so
 * the last write for a session wins — enough for read-side tests.
 */
export async function insertTestCapture(db: Database, projectId: string, options: TestCaptureOptions = {}): Promise<string> {
  const sessionId = options.sessionId ?? "session-1";
  const reason = options.reason ?? { type: "error", name: "TypeError", message: "boom" };
  const events = options.events ?? [{ timestamp: 1, type: "custom", name: "step" }];
  await db
    .insert(visits)
    .values({ projectId, sessionId, timeline: events })
    .onConflictDoUpdate({
      target: [visits.projectId, visits.sessionId],
      set: { timeline: events },
    });
  const timestamp = options.receivedAt === undefined ? sql`now()` : sql`${options.receivedAt}::timestamp`;
  const [row] = await db
    .insert(captures)
    .values({
      projectId,
      sessionId,
      reasonType: reason.type,
      reason,
      meta: { url: options.url ?? "https://shop.example.com/checkout", userAgent: "test-agent", capturedAt: 1 },
      tags: options.tags ?? [],
      occurredAt: timestamp,
      receivedAt: timestamp,
    })
    .returning({ id: captures.id });
  return row.id;
}

/** UTC wall-clock text for `ms` milliseconds ago, millisecond precision: "2026-09-23 10:15:02.123". */
export function pgTimestampAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString().replace("T", " ").replace("Z", "");
}


export interface TestVisitOptions {
  sessionId?: string;
  visitorKey?: string | null;
  startedAt?: Date;
  lastSeenAt?: Date;
  entryPath?: string | null;
  exitPath?: string | null;
  entryUrl?: string | null;
  pageviewCount?: number;
  customEventCount?: number;
  captureCount?: number;
  durationMs?: number | null;
  channel?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  referrer?: string | null;
  referrerHost?: string | null;
  deviceType?: string | null;
  browser?: string | null;
  os?: string | null;
  country?: string | null;
  language?: string | null;
  isBot?: boolean;
  tags?: string[];
  timeline?: unknown[];
}

export async function insertTestVisit(
  db: Database,
  projectId: string,
  options: TestVisitOptions = {}
): Promise<Visit> {
  const [row] = await db
    .insert(visits)
    .values({
      projectId,
      sessionId: options.sessionId ?? "session-1",
      visitorKey: options.visitorKey ?? null,
      ...(options.startedAt ? { startedAt: options.startedAt } : {}),
      ...(options.lastSeenAt ? { lastSeenAt: options.lastSeenAt } : {}),
      entryPath: options.entryPath ?? null,
      exitPath: options.exitPath ?? null,
      entryUrl: options.entryUrl ?? null,
      pageviewCount: options.pageviewCount ?? 0,
      customEventCount: options.customEventCount ?? 0,
      captureCount: options.captureCount ?? 0,
      durationMs: options.durationMs ?? null,
      channel: options.channel ?? null,
      source: options.source ?? null,
      medium: options.medium ?? null,
      campaign: options.campaign ?? null,
      referrer: options.referrer ?? null,
      referrerHost: options.referrerHost ?? null,
      deviceType: options.deviceType ?? null,
      browser: options.browser ?? null,
      os: options.os ?? null,
      country: options.country ?? null,
      language: options.language ?? null,
      isBot: options.isBot ?? false,
      tags: options.tags ?? [],
      timeline: options.timeline ?? [],
    })
    .returning();
  return row;
}

export interface TestPageviewOptions {
  clientId?: string;
  sessionId?: string;
  visitorKey?: string | null;
  path?: string;
  url?: string;
  title?: string | null;
  referrer?: string | null;
  referrerHost?: string | null;
  channel?: string | null;
  source?: string | null;
  occurredAt?: Date;
  durationMs?: number | null;
  deviceType?: string | null;
  browser?: string | null;
  os?: string | null;
  country?: string | null;
  language?: string | null;
  isBot?: boolean;
}

export async function insertTestPageview(
  db: Database,
  projectId: string,
  visitId: string,
  options: TestPageviewOptions = {}
): Promise<Pageview> {
  rowSeq += 1;
  const [row] = await db
    .insert(pageviews)
    .values({
      projectId,
      visitId,
      sessionId: options.sessionId ?? "session-1",
      clientId: options.clientId ?? `pv-${rowSeq}`,
      visitorKey: options.visitorKey ?? null,
      path: options.path ?? "/",
      url: options.url ?? "https://example.com/",
      title: options.title ?? null,
      referrer: options.referrer ?? null,
      referrerHost: options.referrerHost ?? null,
      channel: options.channel ?? null,
      source: options.source ?? null,
      occurredAt: options.occurredAt ?? new Date(),
      durationMs: options.durationMs ?? null,
      deviceType: options.deviceType ?? null,
      browser: options.browser ?? null,
      os: options.os ?? null,
      country: options.country ?? null,
      language: options.language ?? null,
      isBot: options.isBot ?? false,
    })
    .returning();
  return row;
}

export interface TestEventOptions {
  clientId?: string;
  sessionId?: string;
  name?: string;
  occurredAt?: Date;
  type?: string;
  data?: Record<string, unknown>;
  source?: string | null;
  tags?: string[];
}

export async function insertTestEvent(
  db: Database,
  projectId: string,
  visitId: string,
  options: TestEventOptions = {}
): Promise<AnalyticsEvent> {
  rowSeq += 1;
  const [row] = await db
    .insert(events)
    .values({
      projectId,
      visitId,
      sessionId: options.sessionId ?? "session-1",
      clientId: options.clientId ?? `ev-${rowSeq}`,
      name: options.name ?? "event",
      occurredAt: options.occurredAt ?? new Date(),
      type: options.type ?? "custom",
      data: options.data ?? {},
      source: options.source ?? null,
      tags: options.tags ?? [],
    })
    .returning();
  return row;
}
