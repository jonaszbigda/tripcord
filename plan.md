# Tripcord Analytics + Service API Implementation Plan

> **For agentic workers:** Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. One commit per task, conventional commit style, no AI attribution.

**Goal:** Turn Tripcord into a self-hosted product with two lenses on the same data: privacy-first **analytics** (pageviews, visitors, sessions, sources, devices, countries, custom events) and **reprosteps** (the timeline that led to an error or a moment you marked). Add a scoped **service API** so another platform (ezweb) can create projects, mint ingest keys, read analytics and delete data without a Tripcord user session.

**Architecture:** Keep the current reprostep session as the spine. Rename `timeline_sessions` to `visits` and extend it with analytics dimensions. Keep the bounded JSONB timeline (`visits.timeline`, max 500 events) for reprosteps. Add normalized `pageviews` and `events` tables for analytics queries. A new `POST /v1/collect` batch endpoint records pageviews and custom events. The browser SDK gains an opt-in analytics mode. The service API uses hashed, org-scoped, scoped bearer tokens and dedicated `/api/service` routes, never cookie auth.

**Tech stack:** TypeScript, Fastify 5, Drizzle ORM 0.36 + drizzle-kit 0.28, Postgres, `pg`, Vitest 2 + testcontainers, React 18, React Router 7, TanStack Query 5, Tailwind CSS 4, tsup, ESLint flat config.

**Status:** Proposed. This plan assumes the decisions in “Decisions locked for this plan”.

---

## Decisions locked for this plan

These are defaults chosen from the design discussion. Change them before implementation if needed.

1. **Hybrid model, not a full rewrite.** Keep the reprostep JSONB timeline; add normalized analytics facts beside it. A later phase may normalize the timeline if funnels need trace-level events.
2. **Two project flags:** `analyticsEnabled` and `reprostepsEnabled`. Both default to `true` on the server. The SDK’s `analytics` option defaults to `false`, so existing client behaviour is unchanged until a project opts in.
3. **Identity:** cookieless by default. The server computes a daily HMAC visitor key from IP + user agent + project; no IP is stored. `identityMode: 'persistent'` allows a client-generated visitor id in `localStorage` after consent.
4. **Retention:** `RETENTION_DAYS` default becomes 90 for visits, pageviews, events and captures. Each project has a `retentionDays` override (1–730). Staged events keep `STAGING_TTL` (default 24h).
5. **Geo:** country-only, from a trusted proxy header (`GEO_COUNTRY_HEADER`, default `cf-ipcountry`). No city, no raw IP. Optional MaxMind is a later phase.
6. **Bot handling:** server-side detection with `isbot`; bots are stored with `is_bot = true` and excluded from reports by default.
7. **Naming:** DB table `visits`; API `/analytics/sessions`; dashboard label “Sessions”; the existing capture view stays “Reprosteps” while its API path remains `/timelines`.
8. **Service auth:** DB-backed, org-bound service tokens with scopes, managed by org owners in the dashboard and by the admin CLI. No single global env token.
9. **Scale target:** one Postgres instance, up to roughly 50 projects and 10M pageviews/month total. No ClickHouse, Redis, partitioning or rollups in this plan. Document the threshold and revisit later.
10. **MVP scope:** overview, pages, sources, audience, events, sessions/session detail, realtime, compare, export. Funnels, goals, cohorts, saved segments, alerts, rollups and MaxMind are later.

---

## Global constraints

- **No new infrastructure.** Everything runs on Postgres. No Redis, ClickHouse, queue or worker.
- **No raw IP storage.** `request.ip` may be used in memory for rate limiting and the cookieless visitor HMAC, but must never be persisted or logged. Do not add IP columns.
- **Backwards compatibility.** Existing `@tripcord/js` clients, `/v1/timeline`, `/v1/events`, `/v1/sessions`, and all existing `/api/.../timelines` responses keep working. Only additive fields are allowed on old endpoints.
- **Bake is one transaction.** Staging, baking, capture insert and analytics event insert must either all happen or none.
- **Idempotent ingest.** A retried pageview/event with the same client id must not double-count.
- **Service isolation.** A service token can only ever see its own org. Service routes never fall back to cookies. `/api/service` must not enable CORS.
- **CSRF safety.** Exempt `/api/service` from the cookie CSRF guard only because those routes require a bearer token and never read a session cookie. Add tests proving cookie routes are still protected.
- **Privacy defaults.** Page URLs keep origin + path by default; only `utm_*`/`ref` may be kept for attribution. Referrer URLs are trimmed to origin + path. No IP, no keystrokes, no DOM snapshots.
- **Everything client-supplied is rendered as text.** URLs link only for `http:`/`https:`. No `dangerouslySetInnerHTML`.
- **One commit per task**, conventional style (`feat(server): …`, `feat(js): …`, `feat(dashboard): …`, `docs: …`), no AI attribution.
- **Definition of done for every phase:** `npm run build && npm run typecheck && npm run lint && npm test` from the repo root passes, with the new tests included.

---

## Review focus (the cases most likely to be wrong)

1. **Retries don’t double-count.** A `/v1/collect` retry with the same `pageview.id` or `event.id` leaves counts unchanged. (Tasks 4.2, 4.3)
2. **Concurrent collects don’t lose data.** Two collects for one session serialize on the visit row; both pageviews and both events land. (Task 4.2)
3. **Old captures still render after the rename.** A pre-migration `timeline_sessions` row with `events` becomes a `visits` row with `timeline` and still shows in the existing Reprosteps page. (Tasks 3.2, 8.2)
4. **Cookieless visitor counts are honest.** Dashboard/API metadata says when uniques are daily, not cross-range. (Task 5.2)
5. **Service token cannot cross orgs or use cookies.** A token from org A gets 404 for org B resources; a cookie session gets 401 on `/api/service`; `/api/orgs` CSRF still blocks missing Origin. (Tasks 6.2, 6.5)
6. **Retention deletes children before the visit.** `pageviews` and `events` go first; captures survive session pruning; staged-only visits are pruned by `STAGING_TTL`. (Task 8.1)
7. **No IP leaks.** No migration column, log line or response contains an IP; visitor keys are HMACs. (Tasks 2.3, 5.6)
8. **The migration dedupes and preserves.** Several captures in one session still yield one visit, one timeline and multiple capture markers. (Task 3.2)
9. **Filters and timezone boundaries agree** between overview, pages, sources and sessions. (Task 5.4)
10. **The SDK doesn’t double-send or break apps.** `dispose()` removes history listeners; analytics disabled means no pageview requests; `persist: false` still means no reprostep buffer storage. (Tasks 7.5, 7.6)

---

## Prerequisites

From the repo root:

```bash
npm install
npm run build
npm test          # Docker must be running for server tests
```

Useful targeted commands:

```bash
npm test -w server -- src/db/visits.test.ts
npm test -w packages/js
npm test -w dashboard
npm run typecheck
npm run lint
```

New server dependencies (check licenses before adding):

- `bowser` (MIT) for browser/OS/platform parsing.
- `isbot` (Unlicense) for bot detection.

Do **not** add `ua-parser-js` (AGPL-3.0-or-later) or `device-detector-js` (LGPL-3.0) to this MIT project.

---

## File structure

| File | Status | Responsibility |
| --- | --- | --- |
| `server/src/db/schema.ts` | modify | `visits`, `pageviews`, `events`, `serviceTokens`; project/API-key columns |
| `server/drizzle/0009_analytics.sql` + `meta/*` | create | Rename/backfill, new tables, indexes, FKs |
| `server/src/db/visits.ts` | rename/modify | `stageEvents`, `bakeCapture`, `ensureVisit`, `pruneStagedVisits`, shared row shapes |
| `server/src/db/analytics-writes.ts` | create | Transactional `recordCollect` |
| `server/src/db/analytics-reads.ts` | create | Overview, timeseries, pages, sources, audience, events, visits, realtime, export |
| `server/src/db/session-reads.ts` | modify | Update `timelineSessions` → `visits`, `events` → `timeline`; keep response shapes |
| `server/src/analytics/referrer.ts` | create | Referrer/UTM → channel/source/medium/campaign |
| `server/src/analytics/user-agent.ts` | create | Browser/OS/device + bot detection |
| `server/src/analytics/url.ts` | create | Sanitize page/referrer URLs, derive path, allowed query params |
| `server/src/analytics/geo.ts` | create | Country from a trusted header |
| `server/src/analytics/visitor-key.ts` | create | Daily HMAC visitor key; no IP persistence |
| `server/src/lib/time.ts` | create | `isTimeZone`, range parsing/validation, interval choice |
| `server/src/routes/ingest.ts` | modify | Add `POST /v1/collect`; extend old ingest routes |
| `server/src/routes/analytics.ts` | create | Cookie-authenticated analytics read routes |
| `server/src/routes/service.ts` | create | `/api/service` project/key/data routes |
| `server/src/routes/service-tokens.ts` | create | Cookie-authenticated token management routes |
| `server/src/service/scopes.ts` | create | Scope constants and validation |
| `server/src/service/tokens.ts` | create | Generate/hash/find/revoke service tokens |
| `server/src/service/http.ts` | create | `requireServiceToken` middleware |
| `server/src/app.ts` | modify | Register new routes/options; CSRF exemption; rate limits |
| `server/src/config.ts` / `server/src/index.ts` | modify | New env options |
| `server/src/deletion.ts` | modify | Delete new tables; org summary; user token cleanup |
| `server/src/retention.ts` | modify | Per-project retention; staged-only pruning |
| `server/src/routes/projects.ts` | modify | Project GET/PATCH settings; key names |
| `server/src/admin.ts` | modify | `token create/list/revoke` CLI |
| `server/test/db.ts` | modify | Reset order; pageview/event/visit fixtures |
| `packages/js/src/analytics/*` | create | Session, visitor, pageview, queue, transport, context, consent |
| `packages/js/src/index.ts` | modify | Export analytics APIs |
| `packages/js/src/core/types.ts` | modify | Pageview/collect/event types |
| `packages/js/src/browser/createTracer.ts` | modify | Analytics mode wiring |
| `packages/js/README.md` | modify | Analytics config, consent, SPA |
| `dashboard/src/types.ts` | modify | Analytics response types |
| `dashboard/src/queries.ts` | modify | Analytics queries |
| `dashboard/src/App.tsx` | modify | Analytics/reprostep routes |
| `dashboard/src/components/Sidebar.tsx` | modify | Navigation |
| `dashboard/src/components/analytics/*` | create | StatCard, TimeSeriesChart, BarList, filters, tables |
| `dashboard/src/components/sessions/*` | create | Visit list/detail |
| `dashboard/src/pages/analytics/*` | create | Overview, Pages, Sources, Audience, Events, Sessions, Session |
| `dashboard/src/theme.css` | modify | Analytics series/categorical colors |
| `dashboard/src/pages/ProjectSettingsPage.tsx` | modify | Analytics/project settings |
| `dashboard/src/pages/OrgSettingsPage.tsx` | modify | Service tokens |
| `server/README.md`, `README.md`, `docs/analytics.md`, `docs/service-api.md`, `docs/self-hosting.md` | create/modify | Docs, env table, API contract |
| `site/privacy/index.html`, `site/index.html` | modify | Privacy claims and product copy |

---

## Phase 1: Schema, migration and foundations

### Task 1.1: Add the new schema

**Files:**
- Modify: `server/src/db/schema.ts`
- Test: `server/src/db/schema.test.ts` (existing)

**Interfaces:**
- `visits` replaces `timelineSessions`:
  - `id`, `projectId`, `sessionId`, `visitorKey`, `startedAt`, `lastSeenAt`, `endedAt`
  - `entryPath`, `exitPath`, `entryUrl`
  - `pageviewCount`, `customEventCount`, `captureCount`, `durationMs`
  - `channel`, `source`, `medium`, `campaign`, `term`, `content`
  - `referrer`, `referrerHost`
  - `deviceType`, `browser`, `os`, `country`, `language`, `userAgent`, `isBot`
  - `tags`, `meta`, `pendingEvents`, `timeline`, `createdAt`, `updatedAt`
- `pageviews`:
  - `id`, `projectId`, `visitId`, `sessionId`, `clientId`, `visitorKey`
  - `path`, `url`, `title`
  - `referrer`, `referrerHost`, `channel`, `source`, `medium`, `campaign`, `term`, `content`
  - `deviceType`, `browser`, `os`, `country`, `language`
  - `occurredAt`, `receivedAt`, `durationMs`, `isBot`, `meta`
- `events`:
  - `id`, `projectId`, `visitId`, `sessionId`, `clientId`
  - `occurredAt`, `receivedAt`, `type`, `name`, `data`, `source`, `tags`
- `serviceTokens`:
  - `id`, `orgId`, `name`, `tokenHash`, `prefix`, `scopes`, `createdBy`, `createdAt`, `lastUsedAt`, `revokedAt`
- `projects` additions:
  - `externalId`, `timezone`, `retentionDays`, `analyticsEnabled`, `reprostepsEnabled`, `identityMode`, `allowedOrigins`, `updatedAt`
- `apiKeys` additions:
  - `name` (nullable)

**Indexes and constraints:**

```text
visits:       unique (project_id, session_id)
              index (project_id, started_at)
              index (project_id, last_seen_at)
              index (project_id, visitor_key)
              index (project_id, channel)
pageviews:    unique (project_id, client_id)
              index (project_id, occurred_at)
              index (project_id, path, occurred_at)
              index (project_id, visitor_key, occurred_at)
              index (project_id, session_id)
              index (visit_id)
events:       unique (project_id, client_id)
              index (project_id, occurred_at)
              index (project_id, name, occurred_at)
              index (project_id, session_id)
              index (visit_id)
service_tokens: unique (token_hash)
              index (org_id)
projects:     unique (org_id, external_id)
```

- [ ] Add the Drizzle table definitions with types exported.
- [ ] Keep the `timelineSessions` export as a temporary alias? No: rename it to `visits` and update all imports. A temporary alias hides broken references; prefer compiler errors.
- [ ] Ensure `Project` type includes the new columns; update `listProjects` and `findProjectByApiKey` selections.
- [ ] Run `npm run typecheck -w server` and fix the cascade.
- [ ] Commit: `feat(server): add analytics schema`.

### Task 1.2: Write the migration and backfill

**Files:**
- Create: `server/drizzle/0009_analytics.sql`
- Modify: `server/drizzle/meta/_journal.json`, `server/drizzle/meta/0009_snapshot.json`

**Steps:**

1. Generate a baseline migration with `npx drizzle-kit generate --name analytics` from `server/`.
2. Replace the generated destructive SQL with a hand-written, data-preserving migration.
3. Append a migration test that starts from a database with an existing capture/session and verifies the result.

**Required SQL shape:**

```sql
ALTER TABLE "timeline_sessions" RENAME TO "visits";
ALTER TABLE "visits" RENAME COLUMN "events" TO "timeline";

ALTER TABLE "projects"
  ADD COLUMN "external_id" text,
  ADD COLUMN "timezone" text NOT NULL DEFAULT 'UTC',
  ADD COLUMN "retention_days" integer NOT NULL DEFAULT 90,
  ADD COLUMN "analytics_enabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN "reprosteps_enabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN "identity_mode" text NOT NULL DEFAULT 'cookieless',
  ADD COLUMN "allowed_origins" text[] NOT NULL DEFAULT '{}',
  ADD COLUMN "updated_at" timestamp NOT NULL DEFAULT now();

ALTER TABLE "api_keys" ADD COLUMN "name" text;

ALTER TABLE "visits"
  ADD COLUMN "visitor_key" text,
  ADD COLUMN "started_at" timestamp NOT NULL DEFAULT now(),
  ADD COLUMN "last_seen_at" timestamp NOT NULL DEFAULT now(),
  ADD COLUMN "ended_at" timestamp,
  ADD COLUMN "entry_path" text,
  ADD COLUMN "exit_path" text,
  ADD COLUMN "entry_url" text,
  ADD COLUMN "pageview_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN "custom_event_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN "capture_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN "duration_ms" integer,
  ADD COLUMN "channel" text,
  ADD COLUMN "source" text,
  ADD COLUMN "medium" text,
  ADD COLUMN "campaign" text,
  ADD COLUMN "term" text,
  ADD COLUMN "content" text,
  ADD COLUMN "referrer" text,
  ADD COLUMN "referrer_host" text,
  ADD COLUMN "device_type" text,
  ADD COLUMN "browser" text,
  ADD COLUMN "os" text,
  ADD COLUMN "country" text,
  ADD COLUMN "language" text,
  ADD COLUMN "user_agent" text,
  ADD COLUMN "is_bot" boolean NOT NULL DEFAULT false,
  ADD COLUMN "tags" text[] NOT NULL DEFAULT '{}',
  ADD COLUMN "meta" jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Backfill session fields from captures and the old timeline.
UPDATE "visits" v
SET
  started_at = v.created_at,
  last_seen_at = v.updated_at,
  capture_count = c.capture_count,
  entry_url = c.entry_url,
  user_agent = c.user_agent,
  tags = c.tags
FROM (
  SELECT
    project_id,
    session_id,
    count(*)::int AS capture_count,
    (array_agg(meta->>'url' ORDER BY received_at ASC))[1] AS entry_url,
    (array_agg(meta->>'userAgent' ORDER BY received_at DESC))[1] AS user_agent,
    coalesce(array_agg(DISTINCT t.tag) FILTER (WHERE t.tag IS NOT NULL), '{}'::text[]) AS tags
  FROM captures
  LEFT JOIN LATERAL unnest(captures.tags) AS t(tag) ON TRUE
  GROUP BY project_id, session_id
) c
WHERE v.project_id = c.project_id AND v.session_id = c.session_id;
```

Then create `pageviews`, `events`, `service_tokens`, their FKs, unique constraints and indexes. Add the project external-id unique constraint. Do **not** backfill old reprostep events into the analytics `events` table: they belong to the reprostep timeline, not analytics.

- [ ] Verify the migration applies to a fresh DB and to a DB with existing sessions/captures.
- [ ] Verify old sessions have `timeline` populated, `capture_count` correct, and `pageview_count = 0`.
- [ ] Add a migration test (`server/src/db/migrations.test.ts` or a new file) proving no data is lost.
- [ ] Commit: `feat(server): migrate sessions to visits and add analytics tables`.

### Task 1.3: Add parsers and URL hygiene

**Files:**
- Create: `server/src/analytics/referrer.ts`, `user-agent.ts`, `url.ts`, `geo.ts`, `visitor-key.ts`
- Tests alongside each file.

**Interfaces:**

```ts
// referrer.ts
export type Channel = 'direct' | 'organic' | 'social' | 'referral' | 'paid' | 'email' | 'internal' | 'unknown';
export interface Traffic {
  channel: Channel;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
  referrer: string | null;
  referrerHost: string | null;
}
export function parseTraffic(input: {
  pageUrl: string;
  referrer: string | null;
  siteHost: string;
}): Traffic;

// url.ts
export interface SanitizedUrl { url: string; path: string; origin: string; }
export function sanitizePageUrl(value: string, keepParams?: readonly string[]): SanitizedUrl | null;
export function sanitizeReferrer(value: string | null): string | null;
export function referrerHost(value: string | null): string | null;

// user-agent.ts
export interface DeviceInfo {
  browser: string;      // Chrome, Safari, Firefox, Edge, Opera, Samsung Internet, Other
  os: string;           // Windows, macOS, iOS, Android, Linux, Other
  deviceType: string;   // desktop, mobile, tablet, tv, bot, other
  isBot: boolean;
}
export function parseUserAgent(ua: string | undefined): DeviceInfo;

// geo.ts
export function countryFromHeaders(
  headers: Record<string, string | string[] | undefined>,
  headerName: string,
): string | null;

// visitor-key.ts
export function dailyVisitorKey(input: {
  secret: string;
  projectId: string;
  ip: string;
  userAgent: string;
  date?: Date;
}): string;
```

Rules:

- `sanitizePageUrl` keeps `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `ref` only when passed in `keepParams`. It drops fragments and all other query params. It truncates to 2048 characters.
- `sanitizeReferrer` keeps origin + path, drops query and fragment.
- Channel mapping:
  - UTM `medium` containing `cpc|ppc|paid|display` → `paid`; `email` → `email`; `social` → `social`.
  - No UTM + empty/same-host referrer → `direct`.
  - Search hosts (google, bing, duckduckgo, yahoo, yandex, baidu, ecosia, brave, startpage) → `organic`.
  - Social hosts (facebook, instagram, linkedin, twitter/x, tiktok, youtube, pinterest, reddit, whatsapp, telegram) → `social`.
  - Other external host → `referral`.
  - Same host but not the first pageview → `internal`.
- `parseUserAgent` uses `bowser` for browser/OS/platform and `isbot` for bots. Normalize unknown values to `Other`/`other`. Bots still keep their parsed device type but `isBot = true`.
- `countryFromHeaders` uppercases and accepts only two ASCII letters; treats `XX`, `T1`, `A1`, `A2`, `O1` as null.
- `dailyVisitorKey` uses HMAC-SHA256 with `${projectId}|${ip}|${ua}|${YYYY-MM-DD}` and returns lowercase hex. Never log or store the inputs.

- [ ] Write failing tests first for each parser.
- [ ] Implement and pass.
- [ ] Test: same referrer with different key order in UTM yields stable output; query strings are stripped; direct/internal/search/social/paid/email cases; mobile/tablet/desktop/bot UAs; invalid country headers; daily key changes across dates and is stable within a day.
- [ ] Commit: `feat(server): add analytics parsing primitives`.

### Task 1.4: Update test helpers, deletion and retention scaffolding

**Files:**
- Modify: `server/test/db.ts`, `server/src/deletion.ts`, `server/src/retention.ts`
- Tests: `server/src/deletion.test.ts`, `server/src/retention.test.ts`

**Steps:**

- [ ] Update `resetDb` to delete `pageviews`, `events`, `captures`, `visits`, `serviceTokens`, `apiKeys`, `projects`, `invites`, `passwordResets`, `emailVerifications`, `sessions`, `memberships`, `orgs`, `users` in FK-safe order.
- [ ] Add `insertTestVisit`, `insertTestPageview`, `insertTestEvent` helpers mirroring `insertTestCapture`.
- [ ] Update `deleteProject` to delete pageviews/events/captures/visits/apiKeys/project.
- [ ] Update `deleteOrg` to delete service tokens; `orgDeletionSummary` includes pageview/visit counts.
- [ ] Update `deleteUser` to set `serviceTokens.createdBy = null` before deleting the user.
- [ ] Replace `cleanupOldCaptures` with per-project cleanup:
  - `cleanupOldPageviews`, `cleanupOldEvents`, `cleanupOldVisits`, `cleanupOldCaptures` using `projects.retention_days` (fall back to env default).
  - `pruneStagedVisits`: delete visits older than `STAGING_TTL` with no pageviews, no custom events and no captures; clear `pending_events` on older visits that still have data.
  - Keep auth/password cleanup steps.
- [ ] Test: deleting a project removes all facts; deleting an org removes tokens; retention respects a project override; a capture survives visit pruning.
- [ ] Commit: `feat(server): extend deletion and retention`.

---

## Phase 2: Analytics reads and shared time helpers

### Task 2.1: Shared time/range utilities

**Files:**
- Create: `server/src/lib/time.ts`
- Modify: `server/src/routes/timelines.ts`, `server/src/db/session-reads.ts` to import it

**Interfaces:**

```ts
export const RANGES = { '24h': '24 hours', '7d': '7 days', '30d': '30 days', '90d': '90 days' } as const;
export type Range = keyof typeof RANGES;
export function parseRange(value: string | undefined): Range; // default 7d, 400 on unknown
export function isTimeZone(value: string): boolean;
export function intervalFor(range: Range): 'hour' | 'day';
export function previousRange(range: Range): { start: Date; end: Date };
```

- [ ] Move `isTimeZone` out of `routes/timelines.ts` and re-export/update imports.
- [ ] Keep existing `/timelines` behaviour (`24h|7d|30d`) untouched for compatibility; analytics may additionally accept `90d`.
- [ ] Test range parsing, timezone validation and previous-period math.
- [ ] Commit: `refactor(server): share range and timezone helpers`.

### Task 2.2: Analytics read functions

**Files:**
- Create: `server/src/db/analytics-reads.ts`
- Test: `server/src/db/analytics-reads.test.ts`

**Response types (also mirror in `dashboard/src/types.ts`):**

```ts
export interface AnalyticsMeta {
  range: string;
  timezone: string;
  interval: 'hour' | 'day';
  identityMode: 'cookieless' | 'persistent';
  uniqueVisitorsAreDaily: boolean;
  includeBots: boolean;
}

export interface AnalyticsOverview {
  meta: AnalyticsMeta;
  totals: {
    pageviews: number;
    visitors: number;
    sessions: number;
    events: number;
    captures: number;
    bounceRate: number;      // 0..1
    avgDurationMs: number;
  };
  previous?: AnalyticsOverview['totals'];
  series: Array<{
    start: string;
    pageviews: number;
    visitors: number;
    sessions: number;
  }>;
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
  events: Array<{
    id: string;
    name: string;
    data: unknown;
    type: string;
    occurredAt: string;
  }>;
  captures: Array<{
    id: string;
    reasonType: string;
    reason: unknown;
    meta: unknown;
    tags: string[];
    occurredAt: string;
    receivedAt: string;
  }>;
  timeline: Array<unknown>; // the existing reprostep TimelineEvent[]
}
```

**Metric definitions:**

- **Pageviews:** `count(*)` on `pageviews` in range.
- **Visitors:** `count(distinct coalesce(visitor_key, session_id))` on pageviews in range.
- **Sessions:** `count(*)` on `visits` whose `started_at` is in range.
- **Bounce:** a visit with `pageview_count = 1`, `custom_event_count = 0`, `capture_count = 0`.
- **Bounce rate:** bounces / sessions.
- **Avg session duration:** average `last_seen_at - started_at` for sessions in range.
- **Events:** `count(*)` on `events`; `uniqueSessions` = distinct session id.
- **Captures:** count of `captures` in range.
- **Top pages:** group pageviews by `path`; entries/exits from `visits.entry_path`/`exit_path`.
- **Sources:** group visits by channel/source/referrer_host/campaign; pageviews from pageviews joined by visit.
- **Audience:** group visits by device/browser/OS/country/language.
- **Realtime:** pageviews in the last 5 minutes; active visitors = distinct visitor identity.
- **Bots:** excluded by default (`is_bot = false`); `bots=include|only` overrides.

**Filters:**

```ts
interface AnalyticsFilters {
  range: Range;
  timezone: string;
  path?: string;
  channel?: string;
  source?: string;
  country?: string;
  device?: string;   // device_type
  browser?: string;
  os?: string;
  event?: string;
  bots?: 'exclude' | 'include' | 'only';
  includeBots?: boolean; // alias used by the UI; normalize
}
```

- [ ] Implement a single SQL `where` builder; never interpolate raw user strings.
- [ ] Use `db.execute(sql...)` with parameter binding and typed rows, like `session-reads.ts`.
- [ ] Reuse `isoTimestamp`/`generate_series` patterns.
- [ ] Test totals, unique visitors, top pages, sources, audience, events, visits list, session detail, realtime, bot filtering, filters, timezone boundaries and compare.
- [ ] Test empty-project responses return zeroed data, not errors.
- [ ] Commit: `feat(server): add analytics read model`.

---

## Phase 3: Ingestion

### Task 3.1: Analytics write functions

**Files:**
- Create: `server/src/db/analytics-writes.ts`
- Test: `server/src/db/analytics-writes.test.ts`

**Interfaces:**

```ts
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
  type?: 'custom' | 'trace';
  tags?: string[];
}

export interface CollectInput {
  project: Project;
  sessionId: string;
  visitorKey?: string | null;
  pageviews?: CollectPageview[];
  events?: CollectEvent[];
  context?: { screen?: string; language?: string; timezone?: string };
  ip: string;
  userAgent: string | undefined;
}

export async function recordCollect(db: Database, input: CollectInput): Promise<{
  visitId: string;
  sessionId: string;
  pageviews: number;
  events: number;
}>;
```

**Transaction:**

1. `INSERT INTO visits ... ON CONFLICT (project_id, session_id) DO NOTHING`.
2. `SELECT ... FROM visits WHERE project_id/session_id FOR UPDATE`.
3. Insert pageviews with `ON CONFLICT (project_id, client_id) DO NOTHING RETURNING id`; for a pageleave update (`duration_ms` present), update the existing row and do **not** increment `pageview_count`.
4. Insert events with `ON CONFLICT (project_id, client_id) DO NOTHING RETURNING id`.
5. Update the visit:
   - `started_at = least(existing, first occurred_at)`
   - `last_seen_at = greatest(existing, last occurred_at)`
   - `entry_path`/`entry_url` only on insert or when null
   - `exit_path` = last pageview path by occurred_at
   - increment `pageview_count` by inserted pageviews
   - increment `custom_event_count` by inserted events
   - update `duration_ms = extract(epoch from (last_seen_at - started_at)) * 1000`
   - `is_bot = is_bot OR incoming`
   - `visitor_key = coalesce(visitor_key, incoming)`
   - source/device fields `coalesce(existing, incoming)`
   - `tags = union`
   - `meta = existing || incoming`
6. Commit.

Use `xmax = 0` or separate `INSERT ... DO NOTHING` + `UPDATE` to distinguish inserts from updates. Do not increment counts for retries or duration updates.

- [ ] Test: one collect inserts a visit, pageviews and events.
- [ ] Test: a duplicate collect with the same ids changes no counts.
- [ ] Test: two concurrent collects for one session both land (use a transaction/barrier or sequential lock test).
- [ ] Test: a pageleave duration update sets `duration_ms` without incrementing `pageview_count`.
- [ ] Test: a second pageview updates `exit_path` and `last_seen_at` but not `entry_path`.
- [ ] Test: visitor key and attribution are filled only when missing.
- [ ] Commit: `feat(server): add transactional analytics writes`.

### Task 3.2: `POST /v1/collect`

**Files:**
- Modify: `server/src/routes/ingest.ts`
- Test: `server/src/routes/collect.test.ts`

**Payload schema:**

```json
{
  "sessionId": "…",
  "visitorKey": "…",
  "pageviews": [
    {
      "id": "…",
      "url": "https://example.com/pricing?utm_source=newsletter",
      "title": "Pricing",
      "referrer": "https://google.com/",
      "occurredAt": 1700000000000,
      "durationMs": 4200,
      "meta": { "screen": "1440x900" }
    }
  ],
  "events": [
    { "id": "…", "name": "cta_click", "data": { "label": "hero" }, "occurredAt": 1700000000000 }
  ],
  "context": { "screen": "1440x900", "language": "pl-PL", "timezone": "Europe/Warsaw" }
}
```

Rules:

- Required: `sessionId`; at least one of `pageviews`/`events`; max 100 pageviews and 100 events per request.
- `pageview.id` and `event.id` required, 1–100 chars, `[A-Za-z0-9_-]`.
- URL/referrer max 2048; title max 300; event name max 200; data object.
- `occurredAt` optional; clamp future timestamps to now, allow backdated within retention.
- `type` for events: `custom` or `trace`; default `custom`.
- `context` fields max 100.
- Auth uses the existing project API key (`X-Tripcord-Key` or bearer).
- If `project.analyticsEnabled === false`, return 403 `{ error: "Analytics is disabled for this project" }`.
- If `project.allowedOrigins` is non-empty and the request has an `Origin` header not in the list, return 403. Normalize origins to `scheme://host[:port]`. Requests without Origin are allowed (server-to-server).
- Enrich once per request: user agent, device/bot, country, geo, visitor key (if client omitted and `VISITOR_HASH_SECRET` is set), and traffic for the first pageview.
- Response: `202 { sessionId, visitId, accepted: { pageviews, events } }`.
- Add a separate rate limit option: `ANALYTICS_RATE_LIMIT_MAX` default 600/min, keyed by project.
- Keep the existing invalid-key limiter.

- [ ] Register `POST /collect` in the `/v1` plugin.
- [ ] Test: no key → 401; invalid key → 401; analytics disabled → 403; bad origin → 403; valid batch → 202 and rows.
- [ ] Test: retry idempotency at the route level.
- [ ] Test: unknown extra field → 400.
- [ ] Test: rate limit uses the analytics limit, not the reprostep limit.
- [ ] Commit: `feat(server): add pageview collect endpoint`.

### Task 3.3: Extend existing ingest routes

**Files:**
- Modify: `server/src/routes/ingest.ts`, `server/src/db/visits.ts`
- Tests: existing `timeline.test.ts`, `events.test.ts`, new cases

**Changes:**

- `/v1/timeline` (capture):
  - Add optional `visitorKey` to the payload schema.
  - Pass the full `project` to `bakeCapture`.
  - Ensure a visit exists with `startedAt` = min(event timestamps, `meta.capturedAt`) and `lastSeenAt` = now.
  - Parse device/bot from `meta.userAgent`; fill `userAgent`, `entryUrl`, `entryPath`.
  - Merge events into `visits.timeline` exactly as today (cap 500).
  - Increment `capture_count`.
  - If `project.analyticsEnabled`, insert the payload’s custom events into `events` with `ON CONFLICT DO NOTHING`, and increment `custom_event_count` by inserted rows.
  - Keep response `{ id, sessionId, eventCount }`; `eventCount` remains the timeline length.
- `/v1/events` (stage):
  - Ensure a visit exists; update `lastSeenAt`; keep staging in `pending_events`.
  - No analytics rows.
- `/v1/sessions` (mint):
  - Ensure a visit with `startedAt`/`lastSeenAt = now`.
- `bakeCapture` and `stageEvents` must take/accept the new visit columns without changing old behaviour.

- [ ] Test: old `/v1/timeline` payload (no visitorKey) still returns 201 and bakes events.
- [ ] Test: a capture creates a visit with a timeline and capture count.
- [ ] Test: a capture’s custom events appear in `events` when analytics is on and do not duplicate a prior `/v1/collect` event with the same id.
- [ ] Test: `/v1/events` staging still works and doesn’t create analytics rows.
- [ ] Commit: `feat(server): unify captures with visits`.

### Task 3.4: Ingest config and environment

**Files:**
- Modify: `server/src/app.ts`, `server/src/index.ts`, `server/README.md`, `deploy/.env.example`, `deploy/docker-compose.yml`
- Tests: `server/src/config.test.ts` if applicable

**New options/env:**

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANALYTICS_RATE_LIMIT_MAX` | `600` | Collect requests per project per window |
| `ANALYTICS_RATE_LIMIT_WINDOW` | `1 minute` | Collect rate-limit window |
| `SERVICE_RATE_LIMIT_MAX` | `600` | Service API requests per token per window |
| `RETENTION_DAYS` | `90` | Default retention for visits/pageviews/events/captures |
| `VISITOR_HASH_SECRET` | empty | HMAC secret for cookieless visitor keys; required for cross-range visitor quality |
| `GEO_COUNTRY_HEADER` | `cf-ipcountry` | Trusted proxy country header; empty disables |
| `TRUST_PROXY` | `false` | Already exists; document that it must be true behind Caddy for IP hashing/rate limits |

- [ ] Add options to `buildApp` and pass from `index.ts`.
- [ ] Warn once at boot if `VISITOR_HASH_SECRET` is empty; cookieless visitor keys are disabled (unique visitors fall back to sessions).
- [ ] Update env docs and compose passthrough.
- [ ] Commit: `feat(server): configure analytics ingestion`.

---

## Phase 4: Client SDK (`@tripcord/js`)

### Task 4.1: Types and backwards-compatible config

**Files:**
- Modify: `packages/js/src/core/types.ts`, `packages/js/src/browser/createTracer.ts`, `packages/js/src/index.ts`
- Test: `packages/js/src/index.test.ts`

**Config:**

```ts
export interface AnalyticsConfig {
  enabled?: boolean;                  // default false
  autoPageviews?: boolean;            // default true when enabled
  sessionTimeoutMinutes?: number;     // default 30
  visitorIdentity?: 'cookieless' | 'persistent' | 'none'; // default cookieless
  respectDoNotTrack?: boolean;        // default true
  batchSize?: number;                 // default 20
  flushIntervalMs?: number;           // default 5000
  keepQueryParams?: string[];         // default utm_* + ref
}

export interface ReprostepsConfig {
  enabled?: boolean;                  // default true
  persist?: boolean;                  // default true
  maxEvents?: number;                 // default 50
  captureErrors?: boolean;            // default true
  captureTraceAttribute?: boolean;    // default true
}

export interface CreateTracerConfig {
  endpoint: string;                   // remains the /v1/timeline URL
  apiKey: string;
  analytics?: boolean | AnalyticsConfig;
  reprosteps?: boolean | ReprostepsConfig;
  // legacy fields remain supported:
  maxEvents?: number;
  persist?: boolean;
  captureErrors?: boolean;
  captureTraceAttribute?: boolean;
  sessionId?: string;
  seedEvents?: TimelineEvent[];
  sanitizeUrl?: (url: URL) => string;
}
```

- [ ] Normalize `analytics: true` to defaults; `analytics: false/undefined` keeps current behaviour.
- [ ] Normalize `reprosteps: false` to disable buffer/capture/error hooks; analytics can still work.
- [ ] Keep `persist`/`maxEvents`/`captureErrors`/`captureTraceAttribute` as shorthands for `reprosteps`.
- [ ] `init()` returns `{ dispose, flush }` while keeping `dispose` available.
- [ ] Test: existing config still works; `analytics: true` defaults; `reprosteps: false` doesn’t attach error hooks.
- [ ] Commit: `feat(js): add analytics config`.

### Task 4.2: Session, visitor and storage

**Files:**
- Create: `packages/js/src/analytics/session.ts`, `visitor.ts`, `storage.ts`
- Test alongside.

**Rules:**

- Session id:
  - `sessionStorage` key `tripcord:session`, value `{ id, lastActivity }`.
  - If missing or `lastActivity` older than `sessionTimeoutMinutes`, mint a new random id.
  - Update `lastActivity` on every pageview/event.
  - Fall back to in-memory if storage throws.
- Visitor id:
  - `persistent`: `localStorage` key `tripcord:visitor`, random 128-bit id. Only when the host app has consent; the SDK does not decide consent.
  - `cookieless`/`none`: no visitor id; the server computes the daily hash.
  - If storage is blocked, use memory; do not throw.
- Analytics storage is independent of the reprostep buffer. `persist: false` only applies to the reprostep buffer; analytics needs a session id across page loads. Document this clearly.
- Expose `getSessionId()` from the tracer.

- [ ] Test: timeout rolls the id; activity extends it; storage failure falls back; persistent visitor is stable; cookieless returns null.
- [ ] Commit: `feat(js): add analytics identity storage`.

### Task 4.3: Pageviews and SPA navigation

**Files:**
- Create: `packages/js/src/analytics/pageview.ts`
- Modify: `packages/js/src/browser/createTracer.ts`
- Test alongside.

**Rules:**

- On init (analytics enabled + `autoPageviews`), enqueue a pageview for `location.href`.
- Patch `history.pushState`/`history.replaceState` and listen to `popstate`; enqueue a pageview when the URL changes.
- Ignore hash-only changes unless configured (default ignore).
- `document.referrer` only on the first pageview of the visit; subsequent pageviews use `null`.
- Pageview id: random id, stable for duration updates.
- On `pagehide`/`visibilitychange` to hidden, enqueue a duration update for the current pageview: same id + `durationMs`.
- `dispose()` restores history methods and removes listeners.
- Manual `pageview(url?)` API for frameworks that prefer explicit calls.

- [ ] Test: init sends one pageview; pushState sends another; popstate sends one; hash-only doesn’t; dispose removes listeners; duration update uses the same id.
- [ ] Commit: `feat(js): add automatic pageviews`.

### Task 4.4: Batch queue and transport

**Files:**
- Create: `packages/js/src/analytics/queue.ts`, `transport.ts`
- Modify: `packages/js/src/browser/transport.ts`
- Test alongside.

**Rules:**

- Default endpoint: replace a trailing `/v1/timeline` in `endpoint` with `/v1/collect`; allow an explicit `analyticsEndpoint` future option.
- Queue pageviews/events in memory; flush when:
  - queue length ≥ `batchSize` (default 20),
  - `flushIntervalMs` elapses (default 5s),
  - `capture()` is called,
  - pagehide/visibility hidden,
  - `flush()` is called manually.
- Send with `fetch`, `keepalive: true`, `Content-Type: application/json`, `X-Tripcord-Key`.
- On failure: keep the batch for one retry? Simpler and matching existing behaviour: log a warning and drop; do not throw. Document.
- Do not send if analytics is disabled or DNT/GPC is respected and set.
- Do not let analytics failures affect reprosteps.

- [ ] Test: batch size flush; timer flush with fake timers; pagehide flush; failure doesn’t throw; duplicates aren’t enqueued twice.
- [ ] Commit: `feat(js): add analytics queue and transport`.

### Task 4.5: Wire `track`, `capture`, errors and DNT

**Files:**
- Modify: `packages/js/src/browser/createTracer.ts`, `packages/js/src/core/tracer.ts`, `packages/js/src/index.ts`
- Test: `packages/js/src/browser/createTracer.test.ts`

**Rules:**

- `track(name, data)`:
  - If reprosteps enabled: push a custom event to the buffer as today.
  - If analytics enabled: enqueue the same event (same id) for `/v1/collect`.
- `capture(name, data, options)`:
  - Flush analytics first (best-effort), then send `/v1/timeline` as today.
  - If reprosteps is disabled, `capture()` becomes a no-op (or a console warning) because there is no timeline.
- Errors:
  - Attach error hooks only when reprosteps is enabled (current behaviour).
  - Analytics-only projects get errors only if a future `analytics.captureErrors` option exists; not in this plan.
- DNT/GPC:
  - If `respectDoNotTrack` and `navigator.doNotTrack === '1'` or `navigator.globalPrivacyControl === true`, disable analytics (not reprosteps).
- Expose:
  - `pageview(url?)`
  - `getSessionId()`
  - `flush(): Promise<void>`
- Keep `init()` idempotent and dispose-safe.

- [ ] Test: both mode sends the event to collect and keeps it in the buffer; capture flushes and posts a timeline; analytics-only mode doesn’t buffer; DNT disables analytics but not errors; `getSessionId` stable.
- [ ] Commit: `feat(js): wire analytics into the tracer`.

### Task 4.6: Docs, version and package build

**Files:**
- Modify: `packages/js/README.md`, `packages/js/package.json`, `packages/js/tsup.config.ts` if needed
- Modify: `README.md`

**Steps:**

- [ ] Add an “Analytics” section with config, consent example, SPA note, `persist: false` caveat and endpoint derivation.
- [ ] Document that analytics requires `sessionStorage` (or memory) for a session id; `persist: false` only disables the reprostep buffer.
- [ ] Document cookieless vs persistent visitor identity and the daily-unique caveat.
- [ ] Bump `@tripcord/js` to `0.5.0`.
- [ ] Commit: `docs(js): document analytics mode`.

---

## Phase 5: Analytics read API

### Task 5.1: Cookie-authenticated routes

**Files:**
- Create: `server/src/routes/analytics.ts`
- Modify: `server/src/app.ts`
- Test: `server/src/routes/analytics.test.ts`
- Modify: `server/src/routes/isolation.test.ts`

**Routes (all under `/api/orgs/:orgId/projects/:projectId/analytics`):**

```text
GET /overview?range=7d&tz=Europe/Warsaw&compare=true&bots=exclude
GET /timeseries?range=7d&tz=…&metric=pageviews|visitors|sessions
GET /pages?range=7d&limit=20
GET /sources?range=7d
GET /audience?range=7d
GET /events?range=7d&limit=20
GET /realtime
GET /sessions?range=7d&limit=50&cursor=…
GET /sessions/:sessionId
GET /export?format=ndjson|csv&range=7d
```

- [ ] Use the existing `requireUser` + `requireMembership('member')` preValidation.
- [ ] Validate `range`, `tz`, `limit` (1–100), cursor and filters with Fastify/Ajv schemas.
- [ ] Reuse the `isTimeZone` helper and `parseRange`.
- [ ] Add every route to `isolation.test.ts` CASES; run the “covers every registered org-scoped route” test.
- [ ] Test: owner/member can read; outsider gets 404; invalid range/timezone gets 400; empty project returns zeroed data.
- [ ] Commit: `feat(server): add analytics read routes`.

### Task 5.2: Response metadata and honesty

- [ ] Every analytics response includes `meta` with range, timezone, interval, `identityMode`, `uniqueVisitorsAreDaily` (`identityMode === 'cookieless'`), and `includeBots`.
- [ ] Dashboard shows a subtle note when uniques are daily: “Unikalni odwiedzający są liczeni dziennie (tryb bez cookies).”
- [ ] Test: cookieless project returns `uniqueVisitorsAreDaily: true`; persistent returns false.
- [ ] Commit: `feat(server): expose analytics response metadata`.

### Task 5.3: Export

- [ ] Implement NDJSON streaming for `pageviews` + `events` + `visits` + `captures` (one object per line, oldest first).
- [ ] Implement CSV for report tables (overview, pages, sources, audience, events) with a header row and proper escaping.
- [ ] Stream, do not buffer the whole project in memory.
- [ ] Test: NDJSON line count, CSV escaping, empty export.
- [ ] Commit: `feat(server): export analytics data`.

---

## Phase 6: Service API

### Task 6.1: Service tokens

**Files:**
- Create: `server/src/service/scopes.ts`, `server/src/service/tokens.ts`
- Test: `server/src/service/tokens.test.ts`

**Scopes:**

```ts
export const SERVICE_SCOPES = [
  'projects:read',
  'projects:write',
  'keys:write',
  'analytics:read',
  'reprosteps:read',
  'export:read',
  'data:delete',
] as const;
export type ServiceScope = (typeof SERVICE_SCOPES)[number];
```

- Token format: `tps_` + 32 random bytes base64url.
- Store SHA-256 hash only; prefix first 12 chars.
- `projects:write` implies project read for the same project; `keys:write` implies key listing.
- Functions:
  - `generateServiceToken()`
  - `createServiceToken(db, { orgId, name, scopes, createdBy })` → `{ token, serviceToken }`
  - `findServiceToken(db, token)` → `{ serviceToken, org } | undefined` for active tokens
  - `listServiceTokens(db, orgId)`
  - `revokeServiceToken(db, orgId, tokenId)`
- [ ] Test: token shown once/hash stored; revoked token not found; scopes validated; token for org A not found for org B.
- [ ] Commit: `feat(server): add service tokens`.

### Task 6.2: Auth middleware and CSRF exemption

**Files:**
- Create: `server/src/service/http.ts`
- Modify: `server/src/auth/http.ts` (type augmentation) or new module, `server/src/app.ts`
- Test: `server/src/routes/service.test.ts`

**Rules:**

- `requireServiceToken(db, scope?)`:
  - Reads `Authorization: Bearer tps_...` or `X-Tripcord-Service`.
  - Missing → 401 `{ error: "Missing service token" }`.
  - Invalid/revoked → 401.
  - Missing scope → 403.
  - Attaches `request.service = { tokenId, orgId, scopes }`.
  - Updates `last_used_at` at most once per hour (avoid a write per request).
- Modify `csrfGuard`:
  - Return early for `/api/service` (before Origin/Content-Type checks).
  - Keep all current checks for every other `/api` path.
- No CORS registration for `/api/service`.
- Rate limit by token id with `SERVICE_RATE_LIMIT_MAX`.

- [ ] Test: valid token succeeds with no Origin; missing/invalid token 401; insufficient scope 403; cookie-only request 401; `/api/orgs` still 403 without Origin; service token cannot access `/api/orgs`.
- [ ] Commit: `feat(server): add service auth and CSRF exemption`.

### Task 6.3: Project and key endpoints

**Files:**
- Create: `server/src/routes/service.ts`
- Modify: `server/src/db/projects.ts` (`createProject` with settings/externalId, `createApiKey` with name, update functions)
- Test: `server/src/routes/service.test.ts`

**Endpoints:**

```text
GET    /api/service/me
GET    /api/service/projects
POST   /api/service/projects
PUT    /api/service/projects/:externalId
GET    /api/service/projects/:projectId
PATCH  /api/service/projects/:projectId
DELETE /api/service/projects/:projectId
POST   /api/service/projects/:projectId/keys
GET    /api/service/projects/:projectId/keys
POST   /api/service/projects/:projectId/keys/:keyId/revoke
```

Project body:

```json
{
  "name": "Kowalski Podłogi",
  "externalId": "ezweb:42",
  "timezone": "Europe/Warsaw",
  "retentionDays": 90,
  "analyticsEnabled": true,
  "reprostepsEnabled": true,
  "identityMode": "cookieless",
  "allowedOrigins": ["https://kowalski-podlogi.pl"]
}
```

Rules:

- `PUT /projects/:externalId` is idempotent: update by `(orgId, externalId)` if present, else create. Return 200 on update, 201 on create. Path externalId wins over body.
- `POST /projects` creates; duplicate `externalId` → 409.
- `PATCH` updates settings only.
- `DELETE` deletes project data; 404 if not found.
- Validate timezone (`isTimeZone`), retention 1–730, identity enum, allowed origins (parse URL, store origin, max 20).
- Key creation returns plaintext once, with optional `name`.
- All queries scope by `request.service.orgId`.
- Pagination for project list: limit 1–100, default 50; cursor by `createdAt, id` or simple offset for small orgs. Prefer keyset.
- [ ] Test: PUT twice creates once; POST duplicate externalId 409; cross-org project id 404; key mint/revoke; origin validation; timezone validation.
- [ ] Commit: `feat(server): add service project and key API`.

### Task 6.4: Service data endpoints

**Files:**
- Modify: `server/src/routes/service.ts`, `server/src/routes/analytics.ts`/shared read functions
- Test: `server/src/routes/service.test.ts`

**Mirror the cookie read routes under `/api/service/projects/:projectId`:**

```text
GET    /analytics/overview
GET    /analytics/timeseries
GET    /analytics/pages
GET    /analytics/sources
GET    /analytics/audience
GET    /analytics/events
GET    /analytics/realtime
GET    /sessions
GET    /sessions/:sessionId
GET    /timelines
GET    /timelines/summary
GET    /timelines/:sessionId
GET    /export?format=...
DELETE /sessions/:sessionId
DELETE /visitors/:visitorKey
```

- [ ] Reuse the same DB functions as the cookie routes; only auth/scope differs.
- [ ] `data:delete` required for deletes.
- [ ] `export:read` required for exports.
- [ ] `analytics:read` required for analytics/sessions; `reprosteps:read` for timelines.
- [ ] Test: scopes enforced; cross-org 404; reads match cookie route responses for the same fixture.
- [ ] Commit: `feat(server): add service analytics and timeline endpoints`.

### Task 6.5: Token management routes, CLI and dashboard UI

**Files:**
- Create: `server/src/routes/service-tokens.ts`
- Modify: `server/src/app.ts`, `server/src/admin.ts`, `dashboard/src/pages/OrgSettingsPage.tsx`, `dashboard/src/queries.ts`, `dashboard/src/types.ts`, `dashboard/src/components/icons.tsx`
- Test: `server/src/routes/service-tokens.test.ts`, dashboard tests

**Cookie routes (owner only):**

```text
GET  /api/orgs/:orgId/service-tokens
POST /api/orgs/:orgId/service-tokens   { name, scopes }
POST /api/orgs/:orgId/service-tokens/:tokenId/revoke
```

- Add to `isolation.test.ts` CASES.
- CLI:
  ```text
  token create --org <orgId> --name <name> --scopes projects:write,keys:write,analytics:read
  token list [--org <orgId>]
  token revoke <tokenId>
  ```
- Dashboard Org Settings card:
  - Create form (name + scope checkboxes).
  - `OnceSecret` for the token.
  - List with prefix, scopes, created, last used, revoked state.
  - Revoke with confirmation.
- [ ] Test: only owners can manage tokens; token shown once; revoke works; isolation test covers new routes.
- [ ] Commit: `feat(server): add service token management`.

### Task 6.6: Service API docs and ezweb contract

**Files:**
- Create: `docs/service-api.md`
- Modify: `server/README.md`, `README.md`

- [ ] Document auth, scopes, rate limits, error shape and every endpoint.
- [ ] Include the exact ezweb workflow:
  1. `PUT /api/service/projects/ezweb:<tenantId>` with name/timezone/origins.
  2. `POST /api/service/projects/:projectId/keys` and store the plaintext once.
  3. Read `/analytics/overview`, `/sessions`, etc.
  4. Delete on tenant deletion.
- [ ] Document that the service API is server-to-server only, no CORS, no cookie auth.
- [ ] Commit: `docs: add service API contract`.

---

## Phase 7: Dashboard

### Task 7.1: Types and queries

**Files:**
- Modify: `dashboard/src/types.ts`, `dashboard/src/queries.ts`, `dashboard/src/format.ts`
- Test: `dashboard/src/format.test.ts`

- [ ] Add `AnalyticsRange`, `AnalyticsMeta`, `AnalyticsOverview`, `PageRow`, `SourceRow`, `AudienceReport`, `EventRow`, `VisitRow`, `VisitDetail`, `Realtime`.
- [ ] Add query hooks with keys `[org, project, 'analytics', report, filters, timezone]`.
- [ ] Add `formatNumber`, `formatPercent`, `formatDuration`, `formatDelta`, `formatCompactNumber`.
- [ ] Set `staleTime: 30_000` for analytics queries.
- [ ] Commit: `feat(dashboard): add analytics types and queries`.

### Task 7.2: Chart components and tokens

**Files:**
- Create: `dashboard/src/components/analytics/StatCard.tsx`, `TimeSeriesChart.tsx`, `BarList.tsx`, `Delta.tsx`, `ReportTable.tsx`, `RangePicker.tsx`, `FilterBar.tsx`, `EmptyState.tsx`
- Modify: `dashboard/src/theme.css`, `dashboard/src/components/charts/Lines.tsx` (or add `Area.tsx`), `dashboard/src/components/icons.tsx`

- [ ] Extend chart geometry with an area/line renderer using the existing `ChartFrame` and `niceTicks`.
- [ ] Add `StatCard` with value, label, delta and icon.
- [ ] Add `BarList` for top pages/sources/devices with accessible labels and values (never color-only).
- [ ] Add a range picker (24h/7d/30d/90d) and compare toggle.
- [ ] Add filter bar for path/channel/country/device/browser/os/events/bots.
- [ ] Add `EmptyState` variants: no data, analytics off, no pageviews yet, no results for filters.
- [ ] Add design tokens:
  - `--color-series-pageviews`, `--color-series-visitors`, `--color-series-sessions`
  - categorical palette `--color-cat-1` … `--color-cat-8`
  - Keep existing reason-type colors.
- [ ] Check contrast/CVD for the palette on `--color-surface`.
- [ ] Commit: `feat(dashboard): add analytics chart components`.

### Task 7.3: Overview page

**Files:**
- Create: `dashboard/src/pages/analytics/OverviewPage.tsx`
- Test: `dashboard/src/pages/analytics/overview.test.tsx`

- [ ] KPI row: visitors, pageviews, sessions, bounce rate, avg duration, custom events, captures.
- [ ] Time-series chart with pageviews/visitors/sessions toggle and previous-period comparison.
- [ ] Top pages (BarList/table), top sources, devices, countries, top events.
- [ ] Recent sessions list with links.
- [ ] Realtime card (active visitors last 5 minutes, top current paths).
- [ ] Empty/loading/error states.
- [ ] Cookieless note when `uniqueVisitorsAreDaily`.
- [ ] Commit: `feat(dashboard): add analytics overview`.

### Task 7.4: Report pages

**Files:**
- Create: `dashboard/src/pages/analytics/PagesPage.tsx`, `SourcesPage.tsx`, `AudiencePage.tsx`, `EventsPage.tsx`
- Tests alongside.

- [ ] Pages table: path, pageviews, visitors, entries, exits, bounce rate, avg time; row click filters sessions.
- [ ] Sources: channels, sources, referrers, campaigns tabs/sections.
- [ ] Audience: devices, browsers, OS, countries, languages.
- [ ] Events: topology table with count, unique sessions, last seen; row click filters sessions.
- [ ] Export buttons for each report (CSV) and raw export (NDJSON).
- [ ] Commit: `feat(dashboard): add analytics report pages`.

### Task 7.5: Sessions and session detail

**Files:**
- Create: `dashboard/src/pages/analytics/SessionsPage.tsx`, `SessionPage.tsx`, `dashboard/src/components/sessions/*`
- Tests alongside.

- [ ] Sessions list: started time, visitor key (truncated), entry → exit, duration, pageviews, events, captures, source, device, country, bot badge.
- [ ] Filters and cursor pagination.
- [ ] Session detail: chronological combined view of pageviews, custom events, captures and the reprostep timeline. Distinguish pageviews/events/captures visually.
- [ ] Link to the existing capture timeline view for reprostep-only users.
- [ ] Commit: `feat(dashboard): add analytics sessions`.

### Task 7.6: Navigation, routes and project settings

**Files:**
- Modify: `dashboard/src/App.tsx`, `dashboard/src/components/Sidebar.tsx`, `dashboard/src/pages/ProjectLayout.tsx`, `dashboard/src/pages/ProjectSettingsPage.tsx`, `dashboard/src/pages/ProjectsPage.tsx`
- Test: navigation/render tests.

**Routes:**

```text
/orgs/:orgId/projects/:projectId                     → redirect to analytics or timelines
/orgs/:orgId/projects/:projectId/analytics           → Overview
/orgs/:orgId/projects/:projectId/analytics/pages
/orgs/:orgId/projects/:projectId/analytics/sources
/orgs/:orgId/projects/:projectId/analytics/audience
/orgs/:orgId/projects/:projectId/analytics/events
/orgs/:orgId/projects/:projectId/analytics/sessions
/orgs/:orgId/projects/:projectId/analytics/sessions/:sessionId
/orgs/:orgId/projects/:projectId/timelines            → existing Reprosteps
/orgs/:orgId/projects/:projectId/timelines/:sessionId → existing TimelinePage
/orgs/:orgId/projects/:projectId/keys
/orgs/:orgId/projects/:projectId/settings
```

- [ ] Redirect project root based on `analyticsEnabled`; if analytics is off, go to timelines.
- [ ] Sidebar sections: Analytics, Reprosteps, Keys, Settings. Add icons.
- [ ] Keep existing `/timelines/:sessionId` links working.
- [ ] Project Settings card: analytics enabled, reprosteps enabled, timezone, retention days, identity mode, allowed origins. Save via `PATCH /api/orgs/:orgId/projects/:projectId`.
- [ ] Add `GET`/`PATCH` project routes on the server (owner-only for PATCH) and add them to `isolation.test.ts`.
- [ ] Commit: `feat(dashboard): add analytics navigation and settings`.

### Task 7.7: Dashboard tests and polish

- [ ] Test empty, loading, error and data states for overview/report/session pages.
- [ ] Test range/filter changes trigger new queries.
- [ ] Test chart table fallback and keyboard/aria labels.
- [ ] Test mobile layout at 375px.
- [ ] Commit: `test(dashboard): cover analytics pages`.

---

## Phase 8: Reprostep integration, retention and privacy

### Task 8.1: Unified session detail and existing timeline compatibility

**Files:**
- Modify: `server/src/db/session-reads.ts`, `dashboard/src/pages/TimelinePage.tsx`, `dashboard/src/pages/TimelinesPage.tsx`, `dashboard/src/components/timelines/*`
- Test: existing timeline tests

- [ ] Rename `timelineSessions` references to `visits` and `events` to `timeline`.
- [ ] Keep existing `/timelines` response shapes and tests passing.
- [ ] Add pageview counts/source/device badges to the Reprosteps session list and detail where useful.
- [ ] Do not break old captures whose visits were pruned; `captures` still list.
- [ ] Commit: `feat(server): keep reprosteps compatible with visits`.

### Task 8.2: Retention, erasure and privacy behavior

**Files:**
- Modify: `server/src/retention.ts`, `server/src/deletion.ts`, `server/src/routes/service.ts`
- Test: `retention.test.ts`, `deletion.test.ts`, `service.test.ts`

- [ ] Delete pageviews/events before visits; delete captures independently.
- [ ] Apply project retention; fall back to `RETENTION_DAYS`.
- [ ] Clear `pending_events` older than `STAGING_TTL`; delete visits with no facts.
- [ ] Service erasure:
  - `DELETE /api/service/projects/:projectId/sessions/:sessionId` deletes pageviews/events/visit and leaves captures? Decide: delete the visit and its facts; captures are historical markers and can stay, but their timeline disappears. Document.
  - `DELETE /api/service/projects/:projectId/visitors/:visitorKey` deletes all pageviews/events/visits for that key.
- [ ] Add a test proving no IP column exists and no IP is written.
- [ ] Commit: `feat(server): enforce analytics retention and erasure`.

### Task 8.3: Docs, privacy page and product copy

**Files:**
- Create: `docs/analytics.md`
- Modify: `README.md`, `server/README.md`, `docs/self-hosting.md`, `site/privacy/index.html`, `site/index.html`, `packages/js/README.md`
- Modify: `server/src/version.ts`, `server/package.json`, root lockfile

**Content:**

- [ ] Explain the two lenses, project flags, modes and consent.
- [ ] Explain cookieless vs persistent identity and daily-unique caveat.
- [ ] Explain what is collected: page URL (origin+path; UTM/ref only), referrer origin+path, UA-derived device, country from proxy header, custom events, captures.
- [ ] Explain what is never collected: raw IP, keystrokes, DOM snapshots, cross-site tracking.
- [ ] Explain retention defaults and per-project override.
- [ ] Explain bot filtering and DNT/GPC.
- [ ] Update privacy page from “we don't track visitors” to the new accurate wording.
- [ ] Update the landing “Safe to run in production” cards:
  - `persist: false` applies to reprosteps; analytics needs session storage.
  - retention default 90 days.
- [ ] Bump server to `0.5.0` and keep `@tripcord/js` at `0.5.0`.
- [ ] Commit: `docs: document analytics and update privacy claims`.

---

## Phase 9: Later work (explicitly out of scope)

Do not implement in this plan, but leave the data model ready:

- Funnels and path analysis.
- Goals/conversions (mark an event or capture as a goal).
- Cohorts and retention curves.
- Saved segments.
- Daily rollups for 12+ month retention.
- MaxMind/GeoLite2 country/city.
- Realtime map.
- Alerts/digests.
- ClickHouse or table partitioning.
- Session replay/DOM snapshots.
- Cross-domain visitor stitching.
- Hosted SaaS quotas/billing.

---

## API contracts

### `POST /v1/collect`

**Auth:** `X-Tripcord-Key` or `Authorization: Bearer <project key>`.

**Request:**

```json
{
  "sessionId": "string (1-200)",
  "visitorKey": "optional string (8-100, [A-Za-z0-9_-])",
  "pageviews": [
    {
      "id": "string (1-100)",
      "url": "string (<=2048)",
      "title": "optional string (<=300)",
      "referrer": "optional string (<=2048)",
      "occurredAt": 1700000000000,
      "durationMs": 4200,
      "meta": {}
    }
  ],
  "events": [
    {
      "id": "string (1-100)",
      "name": "string (<=200)",
      "data": {},
      "occurredAt": 1700000000000,
      "type": "custom | trace",
      "tags": ["optional", "max", "10"]
    }
  ],
  "context": { "screen": "string", "language": "string", "timezone": "string" }
}
```

**Limits:** max 100 pageviews + 100 events; body limit 256 KiB (existing global).

**Responses:**

- `202 { sessionId, visitId, accepted: { pageviews, events } }`
- `400 { error }` for validation.
- `401 { error }` for missing/invalid key.
- `403 { error }` for analytics disabled or disallowed origin.
- `429 { error }` for rate limit.

### Service API errors

Keep the existing `{ error: string }` shape. Status codes:

- `400` validation.
- `401` missing/invalid service token.
- `403` insufficient scope.
- `404` resource not in the token’s org.
- `409` duplicate `externalId` on `POST`.
- `429` rate limit.
- `500` internal.

### Service scopes

| Scope | Grants |
| --- | --- |
| `projects:read` | list/read projects |
| `projects:write` | create/update/delete projects (implies read) |
| `keys:write` | mint/revoke/list project API keys |
| `analytics:read` | analytics overview/reports/sessions/realtime |
| `reprosteps:read` | timelines/summary/tags/session detail |
| `export:read` | NDJSON/CSV exports |
| `data:delete` | session/visitor erasure |

---

## Client SDK contract

```ts
import { init, track, capture, pageview, flush, getSessionId } from "@tripcord/js";

init({
  endpoint: "https://tripcord.example.com/v1/timeline",
  apiKey: "tpk_…",
  analytics: {
    enabled: true,
    autoPageviews: true,
    visitorIdentity: "cookieless", // or "persistent" after consent
    respectDoNotTrack: true,
  },
  reprosteps: {
    enabled: true,
    persist: true,
    maxEvents: 50,
  },
});

track("cta_click", { label: "hero" });      // analytics event + reprostep breadcrumb
capture("signup.completed", { plan: "team" }); // sends the reprostep timeline
pageview();                                   // manual pageview for custom routers
await flush();                                // flush the analytics queue
const id = getSessionId();                    // join a server-side capture to this session
```

- `analytics` defaults to off. Existing integrations keep working unchanged.
- `reprosteps: false` disables the buffer, error hooks and trace-attribute listener; `capture()` becomes a no-op with a warning.
- `persist: false` only disables the reprostep buffer’s `sessionStorage`. Analytics keeps its session id in `sessionStorage` (or memory if blocked). Document this clearly.
- The analytics endpoint is derived from `endpoint` by replacing a trailing `/v1/timeline` with `/v1/collect`.

---

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | required | Existing |
| `PUBLIC_URL` | `http://localhost:3000` | Existing; CSRF/origin for dashboard |
| `PORT` | `3000` | Existing |
| `RETENTION_DAYS` | `90` | New default; project override applies |
| `STAGING_TTL` | `24h` | Existing |
| `RATE_LIMIT_MAX` | `100` | Existing reprostep ingest |
| `RATE_LIMIT_WINDOW` | `1 minute` | Existing |
| `ANALYTICS_RATE_LIMIT_MAX` | `600` | New collect limit per project |
| `ANALYTICS_RATE_LIMIT_WINDOW` | `1 minute` | New |
| `SERVICE_RATE_LIMIT_MAX` | `600` | New per token |
| `BODY_LIMIT_BYTES` | `262144` | Existing |
| `TRUST_PROXY` | `false` | Set true behind Caddy for IP hash/rate limits |
| `VISITOR_HASH_SECRET` | empty | HMAC secret for cookieless visitor keys |
| `GEO_COUNTRY_HEADER` | `cf-ipcountry` | Trusted proxy header; empty disables |
| `SIGNUP` | `invite-only` | Existing |
| `SMTP_URL`, `EMAIL_FROM` | empty | Existing |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | Existing |
| `TRIPCORD_VERSION` | `0.4` | Deploy image pin; bump with release |

---

## Test matrix

### Server

- Schema/migration: fresh DB; existing sessions/captures; old timeline rows survive; indexes/constraints.
- Parsers: referrer/UTM/channel, URL sanitization, UA/device/bot, geo headers, visitor HMAC.
- Writes: collect inserts; duplicate ids; concurrent collects; duration updates; visit counters; entry/exit.
- Ingest routes: auth, disabled flags, origins, validation, rate limits, old endpoints.
- Analytics reads: totals, unique visitors, compare, ranges, timezones, filters, bot modes, pages, sources, audience, events, sessions, detail, realtime, empty project.
- Export: NDJSON/CSV streaming, escaping.
- Service: token generation/revocation, scopes, isolation, CSRF exemption, project upsert idempotency, key minting, data endpoints, erasure.
- Retention/deletion: per-project retention, staged-only pruning, captures surviving, org/project deletion.
- Isolation: existing suite extended to analytics and service-token routes.

### Client

- Config normalization/backwards compatibility.
- Session timeout/roll, storage fallback, visitor identity modes.
- Auto pageviews/SPA/dispose.
- Queue batching/timer/pagehide/failure.
- `track` in both modes, `capture`, DNT/GPC.
- `getSessionId`, `flush`.

### Dashboard

- Query hooks and filters.
- Overview/report/session rendering and empty/loading/error states.
- Chart table fallback, aria labels, responsive layout.
- Navigation redirects and project settings.

---

## Handover notes

- Start with Phase 1. The migration and schema are the foundation for every later task.
- Do not generate the migration blindly: `drizzle-kit` may produce drop/create statements for the rename. Hand-edit the SQL to `ALTER TABLE ... RENAME` and append the backfill.
- Keep the old `/timelines` endpoints and tests green throughout. If a change breaks an old response shape, stop and add a compatibility shim.
- Prefer small commits per task. Run `npm run typecheck` and the targeted test file after each step.
- When adding routes, always update `server/src/routes/isolation.test.ts` (cookie routes) and add/extend service isolation tests.
- When adding env vars, update `server/README.md`, `deploy/.env.example` and `deploy/docker-compose.yml`.
- When adding client options, update `packages/js/README.md` and keep legacy options working.
- When adding dashboard routes, update `dashboard/src/App.tsx` and the sidebar; run the dashboard tests.
- Do not add raw IP columns, raw IP logs or third-party analytics scripts.
- License check before adding dependencies: `bowser` (MIT) and `isbot` (Unlicense) are approved; `ua-parser-js` (AGPL) and `device-detector-js` (LGPL) are not.

---

## Open questions for the product owner

These do not block Phase 1; record the decision when they arise.

1. Should new projects default `analyticsEnabled` to true, or should analytics stay opt-in even on the server? (This plan defaults true, while the SDK defaults off.)
2. Should retention default to 90 days or 30? (This plan defaults 90, configurable per project.)
3. Is 10M pageviews/month per deployment the right ceiling before adding partitioning/rollups?
4. Do ezweb clients need cross-day unique visitors (persistent identity with consent), or is cookieless daily uniqueness acceptable?
5. Do we want funnels in the first customer-facing release, or is overview/pages/sources/audience/sessions enough?
6. Should the dashboard show country data from Cloudflare headers only, or invest in a bundled MaxMind database?
7. Do we need a public “share this dashboard” link later? Not in this plan.
