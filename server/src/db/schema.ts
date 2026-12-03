import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  index,
  primaryKey,
  unique,
  integer,
  boolean,
} from "drizzle-orm/pg-core";

export const ROLES = ["owner", "member"] as const;
export type Role = (typeof ROLES)[number];

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Stored trimmed and lowercased — see normalizeEmail() in db/users.ts.
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  // NULL for users who only log in with GitHub. Format: see auth/password.ts.
  passwordHash: text("password_hash"),
  // GitHub's numeric user id, as text.
  githubId: text("github_id").unique(),
  // NULL until the owner opens a verification link. Only enforced while
  // verification is active (SIGNUP=open with SMTP); see email-verification.ts.
  emailVerifiedAt: timestamp("email_verified_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    // SHA-256 of the cookie token. The token itself is never stored.
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    // Fixed at creation (30 days); not extended on use.
    expiresAt: timestamp("expires_at").notNull(),
  },
  (table) => ({
    userIdx: index("sessions_user_idx").on(table.userId),
  })
);

export const orgs = pgTable("orgs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // Plain text, not a Postgres enum: validity is enforced in code, so a new
    // role is a code change rather than a migration.
    role: text("role").$type<Role>().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.orgId, table.userId] }),
    userIdx: index("memberships_user_idx").on(table.userId),
  })
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // NULL for a signup invite, which creates a new account with its own org
    // (see signUp in accounts.ts). Only the admin CLI creates those.
    orgId: uuid("org_id").references(() => orgs.id),
    // SHA-256 of the tpi_ token. The token is shown once, at creation.
    tokenHash: text("token_hash").notNull().unique(),
    role: text("role").$type<Role>().notNull(),
    // NULL for invites made by the admin CLI, and once the creator deletes their account.
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    acceptedBy: uuid("accepted_by").references(() => users.id),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => ({
    orgIdx: index("invites_org_idx").on(table.orgId),
  })
);

export const passwordResets = pgTable(
  "password_resets",
  {
    // SHA-256 of the tpr_ token. The token itself only ever travels in the email.
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // The address the link went to: a link only works while the account still
    // has that address, so it can't vouch for one the user changed to since.
    email: text("email").notNull(),
    // Set from the server's clock (not defaultNow) so the 2-minute cooldown
    // compares like with like.
    createdAt: timestamp("created_at").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
  },
  (table) => ({
    userIdx: index("password_resets_user_idx").on(table.userId),
  })
);

export const emailVerifications = pgTable(
  "email_verifications",
  {
    // SHA-256 of the tpv_ token. The token itself only ever travels in the email.
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // The address the link went to: a link only verifies that address.
    email: text("email").notNull(),
    // Set from the server's clock (not defaultNow), as in password_resets, so the
    // cooldown and daily limit compare like with like.
    createdAt: timestamp("created_at").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    // Set when the link is used, or when a newer link or an address change
    // replaces it. Rows stay until the daily cleanup, so they count toward the
    // daily send limit.
    usedAt: timestamp("used_at"),
  },
  (table) => ({
    userIdx: index("email_verifications_user_idx").on(table.userId),
  })
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id),
    name: text("name").notNull(),
    // Stable id from another platform (e.g. "ezweb:42"); unique per org.
    externalId: text("external_id"),
    // IANA zone used to cut analytics days.
    timezone: text("timezone").notNull().default("UTC"),
    // Per-project override for visits, pageviews, events and captures.
    retentionDays: integer("retention_days").notNull().default(90),
    analyticsEnabled: boolean("analytics_enabled").notNull().default(true),
    reprostepsEnabled: boolean("reprosteps_enabled").notNull().default(true),
    identityMode: text("identity_mode").notNull().default("cookieless"),
    // Origins allowed to send collect requests; empty allows every origin.
    allowedOrigins: text("allowed_origins").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    orgIdx: index("projects_org_idx").on(table.orgId),
    orgExternalUq: unique("projects_org_external_uq").on(table.orgId, table.externalId),
  })
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    // SHA-256 of the full key, lowercase hex. The plaintext key is never stored.
    keyHash: text("key_hash").notNull().unique(),
    // First 12 characters of the key, so keys can be told apart in listings.
    prefix: text("prefix").notNull(),
    // Optional human label, e.g. "ezweb production".
    name: text("name"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    // NULL = active. Revocation is a soft delete so there's a record of which keys existed.
    revokedAt: timestamp("revoked_at"),
  },
  (table) => ({
    projectIdx: index("api_keys_project_idx").on(table.projectId),
  })
);

// The spine of both lenses: one row per session, with a bounded reprostep
// timeline and the dimensions analytics reports on.
export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    sessionId: text("session_id").notNull(),
    // Daily HMAC for cookieless projects; a client id for persistent identity.
    visitorKey: text("visitor_key"),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
    endedAt: timestamp("ended_at"),
    entryPath: text("entry_path"),
    exitPath: text("exit_path"),
    entryUrl: text("entry_url"),
    pageviewCount: integer("pageview_count").notNull().default(0),
    customEventCount: integer("custom_event_count").notNull().default(0),
    captureCount: integer("capture_count").notNull().default(0),
    durationMs: integer("duration_ms"),
    channel: text("channel"),
    source: text("source"),
    medium: text("medium"),
    campaign: text("campaign"),
    term: text("term"),
    content: text("content"),
    referrer: text("referrer"),
    referrerHost: text("referrer_host"),
    deviceType: text("device_type"),
    browser: text("browser"),
    os: text("os"),
    country: text("country"),
    language: text("language"),
    userAgent: text("user_agent"),
    isBot: boolean("is_bot").notNull().default(false),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    // Staged, invisible until a capture. Deduped by id on bake.
    pendingEvents: jsonb("pending_events").notNull().default(sql`'[]'::jsonb`),
    // Baked, visible. The session's whole reprostep timeline, oldest first.
    timeline: jsonb("timeline").notNull().default(sql`'[]'::jsonb`),
    // Stamped on every write (stage or bake); drives pruning.
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    projectSessionUq: unique("visits_project_session_uq").on(table.projectId, table.sessionId),
    projectStartedIdx: index("visits_project_started_idx").on(table.projectId, table.startedAt),
    projectLastSeenIdx: index("visits_project_last_seen_idx").on(table.projectId, table.lastSeenAt),
    projectVisitorIdx: index("visits_project_visitor_idx").on(table.projectId, table.visitorKey),
    projectChannelIdx: index("visits_project_channel_idx").on(table.projectId, table.channel),
  })
);

// One row per pageview, the fact table behind page/traffic reports.
export const pageviews = pgTable(
  "pageviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id),
    sessionId: text("session_id").notNull(),
    // Client-generated id; the idempotency key for retries.
    clientId: text("client_id").notNull(),
    visitorKey: text("visitor_key"),
    path: text("path").notNull(),
    url: text("url").notNull(),
    title: text("title"),
    referrer: text("referrer"),
    referrerHost: text("referrer_host"),
    channel: text("channel"),
    source: text("source"),
    medium: text("medium"),
    campaign: text("campaign"),
    term: text("term"),
    content: text("content"),
    deviceType: text("device_type"),
    browser: text("browser"),
    os: text("os"),
    country: text("country"),
    language: text("language"),
    occurredAt: timestamp("occurred_at").notNull(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
    durationMs: integer("duration_ms"),
    isBot: boolean("is_bot").notNull().default(false),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
  },
  (table) => ({
    projectClientUq: unique("pageviews_project_client_uq").on(table.projectId, table.clientId),
    projectOccurredIdx: index("pageviews_project_occurred_idx").on(table.projectId, table.occurredAt),
    projectPathIdx: index("pageviews_project_path_idx").on(table.projectId, table.path, table.occurredAt),
    projectVisitorIdx: index("pageviews_project_visitor_idx").on(table.projectId, table.visitorKey, table.occurredAt),
    projectSessionIdx: index("pageviews_project_session_idx").on(table.projectId, table.sessionId),
    visitIdx: index("pageviews_visit_idx").on(table.visitId),
  })
);

// Custom analytics events (track() calls), separate from the reprostep timeline.
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id),
    sessionId: text("session_id").notNull(),
    // Client-generated id; the idempotency key for retries.
    clientId: text("client_id").notNull(),
    occurredAt: timestamp("occurred_at").notNull(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
    type: text("type").notNull().default("custom"),
    name: text("name").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    source: text("source"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  },
  (table) => ({
    projectClientUq: unique("events_project_client_uq").on(table.projectId, table.clientId),
    projectOccurredIdx: index("events_project_occurred_idx").on(table.projectId, table.occurredAt),
    projectNameIdx: index("events_project_name_idx").on(table.projectId, table.name, table.occurredAt),
    projectSessionIdx: index("events_project_session_idx").on(table.projectId, table.sessionId),
    visitIdx: index("events_visit_idx").on(table.visitId),
  })
);

// Org-scoped bearer tokens for the server-to-server service API.
export const serviceTokens = pgTable(
  "service_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id),
    name: text("name").notNull(),
    // SHA-256 of the tps_ token; the plaintext is shown once.
    tokenHash: text("token_hash").notNull().unique(),
    // First 12 characters, for listings.
    prefix: text("prefix").notNull(),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => ({
    orgIdx: index("service_tokens_org_idx").on(table.orgId),
  })
);

// A marked moment on a session — a reason. Events live on the session, not here,
// so several captures in one session never duplicate the timeline.
export const captures = pgTable(
  "captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    // Plain text, not an FK: pruning the session row must never touch captures.
    sessionId: text("session_id").notNull(),
    reasonType: text("reason_type").notNull(),
    reason: jsonb("reason").notNull(),
    meta: jsonb("meta").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    // When the moment happened (from the payload), and when we stored it.
    occurredAt: timestamp("occurred_at").notNull(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
  },
  (table) => ({
    projectReceivedIdx: index("captures_project_received_idx").on(table.projectId, table.receivedAt),
    projectReasonTypeIdx: index("captures_project_reason_type_idx").on(table.projectId, table.reasonType),
    projectSessionIdx: index("captures_project_session_idx").on(table.projectId, table.sessionId),
    tagsIdx: index("captures_tags_idx").using("gin", table.tags),
  })
);

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Org = typeof orgs.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type Invite = typeof invites.$inferSelect;
export type PasswordReset = typeof passwordResets.$inferSelect;
export type EmailVerification = typeof emailVerifications.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Visit = typeof visits.$inferSelect;
export type Pageview = typeof pageviews.$inferSelect;
export type AnalyticsEvent = typeof events.$inferSelect;
export type ServiceToken = typeof serviceTokens.$inferSelect;
export type Capture = typeof captures.$inferSelect;
