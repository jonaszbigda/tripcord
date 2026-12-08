# @tripcord/server

The ingest API for Tripcord. It receives the timelines that `@tripcord/js` (the browser
client) sends when something goes wrong, and the analytics batches it sends when a
project opts in. It validates them and stores them in Postgres behind a per-project
API key. It also serves the dashboard (`dashboard/` in this repo), where people sign
up, create projects, manage API keys and read timelines and analytics reports.

## Running it

To run a released version in production, see
[`docs/self-hosting.md`](../docs/self-hosting.md). This section covers running from
source.

The simplest way to run the server plus its Postgres database is `docker compose`
from the repo root:

```bash
docker compose up -d --build
```

This starts a `postgres` container and a `server` container (built from
[`Dockerfile`](Dockerfile)), runs pending migrations automatically on boot, and
exposes the API on `http://localhost:3000`.

Check it's alive:

```bash
curl http://localhost:3000/health
# {"status":"ok","version":"0.5.0"}
```

Tear it down (including the Postgres volume) with:

```bash
docker compose down -v
```

To run the server directly with Node instead (e.g. for local development against
a Postgres you're already running):

```bash
npm install
npm run build -w server
DATABASE_URL=postgres://tripcord:tripcord@localhost:5432/tripcord npm run start -w server
```

## First run: create the first account

Open `http://localhost:3000`. On a fresh instance, signup is open for exactly one
person. The first account created becomes the instance's first org owner. If
projects existed before accounts did, they sit in a `Default` org, and the first
account becomes its owner.

After that, with the default `SIGNUP=invite-only`, people join only through invite
links, which org owners create on the **Members** page. Set `SIGNUP=open` to let
anyone who can reach the instance sign up; each new user gets their own org.

### GitHub login (optional)

1. Create a GitHub OAuth App (GitHub → Settings → Developer settings → OAuth Apps).
   Set **Authorization callback URL** to `<PUBLIC_URL>/api/auth/github/callback`,
   e.g. `http://localhost:3000/api/auth/github/callback`.
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` on the server. For GitHub
   Enterprise Server, also set `GITHUB_BASE_URL`.

Users can then sign in with GitHub, or connect GitHub to an existing account in
their settings. A GitHub login is never linked to an existing account by email
automatically.

### Developing the dashboard

Run the server with `PUBLIC_URL=http://localhost:5173`, then run
`npm run dev -w dashboard`. Vite proxies `/api` to the server on port 3000, and the
server's same-origin check expects requests from the Vite origin.

## The admin CLI

Day-to-day, projects and keys are created in the dashboard. The admin CLI in the
server image is for bootstrap and recovery. Keys are stored hashed, so a key is
printed **once**, when it's created.

Find the org id with `org list`.

With `docker compose`:

```bash
docker compose exec server node server/dist/cli.js project create --org <orgId> "your-project-name"
# Created project "your-project-name" (<project-id>)
# tpk_...
# Store this API key now. It will not be shown again.
```

Or locally, against a Postgres you're already running:

```bash
DATABASE_URL=postgres://tripcord:tripcord@localhost:5432/tripcord \
  npm run admin -w server -- project create --org <orgId> "your-project-name"
```

Use the printed `tpk_...` key as the `apiKey` passed to `init()` in `@tripcord/js`; it's
sent as the `X-Tripcord-Key` header.

All commands:

| Command                                 | What it does                                                   |
| ---------------------------------------- | -------------------------------------------------------------- |
| `org list`                              | List orgs with member and project counts.                      |
| `project create --org <orgId> <name>`   | Create a project in an org, with its first API key.            |
| `project list`                          | List projects with their org and number of active keys.        |
| `key create <projectId>`                | Mint an additional key for a project.                          |
| `key list <projectId>`                  | List a project's keys (prefix, created, revoked).              |
| `key revoke <keyId>`                    | Revoke a key. Ingest rejects it immediately.                   |
| `user reset-password <email>`           | Print a new random password once and log the user out everywhere. |
| `user delete <email> [--yes]`           | Delete a user and the orgs where they're the only member. Without `--yes`, only shows what would be deleted. |
| `org delete <orgId> [--yes]`            | Delete an org with its projects, keys, captures and sessions. Without `--yes`, only shows what would be deleted. |
| `invite create [--email <address>]`     | Create a signup invite: a new account with its own org, on an `invite-only` instance. Prints the link once; with `--email` (needs SMTP), also emails it. |
| `invite list`                           | List pending signup invites.                                   |
| `invite revoke <inviteId>`              | Revoke a pending signup invite.                                |

To rotate a key without dropping events: `key create`, deploy the new key to your
app, then `key revoke` the old one.

The CLI applies any pending database migrations before running a command, so it
works on a fresh database before the server has started. Run any command with
`--help` (or `-h`) to print the usage.

### Upgrading from a version before API key hashing

Older versions stored one plaintext key per project in `projects.api_key`. The
migration that introduces hashed keys **drops that column without carrying keys
over**, so after upgrading every existing key is rejected with `401`. The browser
client doesn't surface failed sends, so this is silent on the app side.

After upgrading, for each existing project:

1. `project list` to find it. Projects from before the upgrade show `0` active keys.
2. `key create <projectId>` to mint a new key.
3. Deploy the new key to the app's `init({ apiKey })` config.

## Environment variables

| Variable            | Required | Default        | Description                                                              |
| -------------------- | -------- | -------------- | -------------------------------------------------------------------------- |
| `DATABASE_URL`        | yes      | —              | Postgres connection string.                                              |
| `PORT`                | no       | `3000`         | Port the HTTP server listens on.                                          |
| `RETENTION_DAYS`      | no       | `90`           | Default retention for visits, pageviews, events and captures. A project can override it (1–730 days). |
| `STAGING_TTL`         | no       | `24h`          | How long staged (not-yet-baked) events and idle sessions are kept before the retention job prunes them. Accepts `s`/`m`/`h`/`d`, e.g. `1h`, `7d`. |
| `RATE_LIMIT_MAX`      | no       | `100`          | Max ingest requests (`/v1/timeline`, `/v1/events`, `/v1/sessions`) per project per `RATE_LIMIT_WINDOW`. |
| `RATE_LIMIT_WINDOW`   | no       | `1 minute`     | Rate-limit window, as a string `@fastify/rate-limit` understands.         |
| `ANALYTICS_RATE_LIMIT_MAX` | no    | `600`          | Collect requests per project per window.                                  |
| `ANALYTICS_RATE_LIMIT_WINDOW` | no | `1 minute`     | Collect rate-limit window.                                                |
| `SERVICE_RATE_LIMIT_MAX` | no     | `600`          | Service API requests per token per window.                                |
| `VISITOR_HASH_SECRET` | no       | —              | HMAC secret for cookieless daily visitor keys. Without it unique visitors fall back to sessions. |
| `GEO_COUNTRY_HEADER`  | no       | `cf-ipcountry` | Trusted proxy header carrying a two-letter country. Empty disables geo.    |
| `BODY_LIMIT_BYTES`    | no       | `262144` (256 KiB) | Max accepted request body size, in bytes.                            |
| `LOG_LEVEL`           | no       | `info`         | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`).       |
| `PUBLIC_URL`           | no       | `http://localhost:3000` | The dashboard's external URL. Used for the same-origin check on `/api`, `Secure` cookies (when https), invite links and the GitHub callback. |
| `SIGNUP`               | no       | `invite-only`  | `invite-only` (first user, then invite links) or `open` (anyone can sign up). |
| `GITHUB_CLIENT_ID`     | no       | —              | With `GITHUB_CLIENT_SECRET`, enables GitHub login.                        |
| `GITHUB_CLIENT_SECRET` | no       | —              | See above. Setting only one of the two fails startup.                     |
| `GITHUB_BASE_URL`      | no       | `https://github.com` | GitHub Enterprise Server URL.                                       |
| `SMTP_URL`             | no       | —              | SMTP connection URL, e.g. `smtps://user:pass@smtp.example.com:465`. With `EMAIL_FROM`, enables password reset by email and `invite create --email`. With SIGNUP=open, also turns on email verification for password signups. |
| `EMAIL_FROM`           | no       | —              | From header of those emails, e.g. `Tripcord <no-reply@example.com>`. Setting only one of the two fails startup. |
| `TRUST_PROXY`          | no       | `false`        | Set `true` behind a reverse proxy so login, rate limits and the cookieless visitor hash see real client IPs. |
| `DASHBOARD_DIR`        | no       | `../dashboard/dist` next to the server | Where the built dashboard is served from.         |

## API

The cookie-authenticated dashboard API lives under `/api/orgs/...`. The
server-to-server **service API** lives under `/api/service`, authenticates with
an org-scoped bearer token and never reads cookies. See
[docs/service-api.md](../docs/service-api.md) for the full contract.

`POST /v1/collect` — records analytics in a batch: pageviews and custom events,
idempotent on the client-supplied `pageview.id` / `event.id`. Requires the same
project key. Returns `202 { sessionId, visitId, accepted: { pageviews, events } }`.
At most 100 pageviews and 100 events per request. A request with a `durationMs`
pageview is treated as a pageleave: it updates the existing pageview instead of
counting a second one.

`POST /v1/timeline` — records a capture and **bakes** the session: it merges the
session's staged events with the ones in the payload, deduped by event `id` (or a
content hash) and ordered by time, then stores a capture marker. Accepts the
`TimelinePayload` shape (see `@tripcord/js`), authenticated via `X-Tripcord-Key`
or `Authorization: Bearer`. Returns `201 { id, sessionId, eventCount }`. The
payload's `events` may be empty; it accepts an optional `tags` array (at most 10
tags, each matching `^[a-z0-9][a-z0-9_.:-]{0,49}$`).

`POST /v1/events` — stages events for a session without making them visible.
Body: `{ sessionId, events: [{ id?, source?, timestamp, type, name, data? }] }`;
`source` defaults to `"server"`. Returns `202 { sessionId, staged }`. Staged
events are baked by the next capture and pruned after `STAGING_TTL` if none comes.

`POST /v1/sessions` — mints a session id: `201 { sessionId }`. Useful for a
backend that wants to create the id and hand it to the browser.

The ingest routes authenticate with `X-Tripcord-Key` or
`Authorization: Bearer`, and share one per-IP invalid-key limit.

`GET /health` — liveness check, always `200 { status: "ok", version }`, where
`version` is the running server's version.

`/api/*` holds the dashboard's JSON API. It's cookie-authenticated, same-origin only,
and has no CORS. See `docs/superpowers/specs/2026-09-23-repro-dashboard-accounts-design.md`.

The session viewer reads through `GET /api/orgs/:orgId/projects/:projectId/timelines`
(a filtered, keyset-paginated list of sessions that have a capture),
`…/timelines/summary` (volume buckets and top reasons, counting captures),
`…/timelines/tags` and `…/timelines/:sessionId` (the session's merged timeline and
its capture markers). Any member of the org can call them. See
`docs/superpowers/specs/2026-10-09-tripcord-sessions-design.md`.

The analytics reports read through `GET /api/orgs/:orgId/projects/:projectId/analytics/overview`,
`…/analytics/timeseries`, `…/analytics/pages`, `…/analytics/sources`,
`…/analytics/audience`, `…/analytics/events`, `…/analytics/realtime` and
`…/analytics/sessions` (plus `…/sessions/:sessionId` for one session's pageviews,
events, captures and timeline). Shared filters are `range`, `tz`, `bots`, `path`,
`channel`, `source`, `country`, `device`, `browser`, `os` and `event`. The same
prefix with `/export?format=csv&report=…` downloads a report. See
[`docs/analytics.md`](../docs/analytics.md).

Hosted-beta additions (see `docs/superpowers/specs/2026-09-24-tripcord-hosted-beta-design.md`):

- `POST /api/auth/password-reset` and `POST /api/auth/password-reset/confirm` exist
  only when SMTP is configured. The first always answers `204`.
- Email verification (see `docs/superpowers/specs/2026-09-24-tripcord-email-verification-design.md`)
  is active with `SIGNUP=open` and SMTP configured. Then password signups start
  unverified, and every cookie-authenticated route except `GET /api/me`,
  `DELETE /api/me`, `POST /api/me/verify-email/resend` and `PATCH /api/me/email`
  answers `403 { "error": "Email not verified" }` until the user opens the emailed
  link, which calls `POST /api/auth/verify-email`. These three routes exist only
  while verification is active. Connecting GitHub (`intent=connect`) is refused
  for unverified users: it redirects to `/` without linking. `GET /api/me`
  includes `user.emailVerified`, and `GET /api/auth/config` includes
  `emailVerification`.
- `DELETE /api/orgs/:orgId/projects/:projectId` and `DELETE /api/orgs/:orgId` (owners)
  delete a project or an org with everything under it. `DELETE /api/me` deletes the
  caller's account, and answers `409` with the blocking orgs if they're the only
  owner of an org with other members.
- `GET /api/orgs/:orgId/projects/:projectId/export` (any member) streams the
  project's timelines as NDJSON, oldest first.

Every error response, on any route, is `{ "error": "message" }` — 4xx bodies include
a client-facing reason (e.g. a validation failure), 5xx bodies are deliberately
generic (`"Internal Server Error"`) and never leak internal error text.

## Development

```bash
npm test -w server        # vitest, spins up Postgres via testcontainers
npm run build -w server    # tsc
npm run typecheck -w server
npm run lint -w server
```

`npm run build`/`typecheck` first rebuild `@tripcord/js` (via `prebuild`/`pretypecheck`
hooks), since this package's types depend on its built `dist/`.

## License

MIT — see [`../LICENSE`](../LICENSE).
