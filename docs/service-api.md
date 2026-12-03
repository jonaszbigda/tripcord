# Service API

The service API lets another platform (for example ezweb) manage Tripcord
projects and read their data **without a Tripcord user session**. It is
server-to-server only: bearer tokens, no cookies, no CORS.

Base path: `/api/service`.

## Authentication

Every request needs a service token, created by an org owner in **Org settings →
Service tokens** or with the admin CLI:

```bash
tripcord-admin token create --org <orgId> --name ezweb \
  --scopes projects:write,keys:write,analytics:read
```

Send it as either header:

```http
Authorization: Bearer tps_…
X-Tripcord-Service: tps_…
```

The plaintext token is shown once. Only its SHA-256 hash is stored. A token can
only ever see its own org: a project id from another org returns `404`.

### Scopes

| Scope | Grants |
| --- | --- |
| `projects:read` | list and read projects |
| `projects:write` | create, update and delete projects (implies read) |
| `keys:write` | mint, list and revoke project API keys |
| `analytics:read` | analytics overview, reports, sessions and realtime |
| `reprosteps:read` | timelines, summaries, tags and session detail |
| `export:read` | NDJSON export |
| `data:delete` | session and visitor erasure |

Missing or invalid token: `401`. Valid token without the required scope: `403`.
Unknown or foreign resource: `404`. Duplicate `externalId` on create: `409`.

Rate limit: `SERVICE_RATE_LIMIT_MAX` requests per token per window (default 600
per minute).

## Projects

```text
GET    /api/service/me
GET    /api/service/projects?limit=50&cursor=…
POST   /api/service/projects
PUT    /api/service/projects/:externalId
GET    /api/service/projects/:projectId
PATCH  /api/service/projects/:projectId
DELETE /api/service/projects/:projectId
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

- `PUT /projects/:externalId` is idempotent: it creates the project (`201`) or
  updates it (`200`) by `(orgId, externalId)`. The path value wins over the body.
- `POST` rejects a duplicate `externalId` with `409`.
- `timezone` must be an IANA zone. `retentionDays` is 1–730. `identityMode` is
  `cookieless` or `persistent`. `allowedOrigins` are normalized to
  `scheme://host[:port]`; up to 20.
- `DELETE` removes the project, keys, visits, pageviews, events and captures.

## Project keys

```text
GET    /api/service/projects/:projectId/keys
POST   /api/service/projects/:projectId/keys       { "name": "prod" }
POST   /api/service/projects/:projectId/keys/:keyId/revoke
```

The key is returned once, in `{ apiKey, key }`. Send it from the browser SDK as
`X-Tripcord-Key`.

## Analytics

```text
GET /api/service/projects/:projectId/analytics/overview?range=7d&tz=Europe/Warsaw&compare=true
GET /api/service/projects/:projectId/analytics/timeseries
GET /api/service/projects/:projectId/analytics/pages
GET /api/service/projects/:projectId/analytics/sources
GET /api/service/projects/:projectId/analytics/audience
GET /api/service/projects/:projectId/analytics/events
GET /api/service/projects/:projectId/analytics/realtime
GET /api/service/projects/:projectId/sessions
GET /api/service/projects/:projectId/sessions/:sessionId
GET /api/service/projects/:projectId/export?format=ndjson
DELETE /api/service/projects/:projectId/sessions/:sessionId
DELETE /api/service/projects/:projectId/visitors/:visitorKey
```

Filters shared by reports: `range` (`24h|7d|30d|90d`), `tz`, `bots`
(`exclude|include|only`), `path`, `channel`, `source`, `country`, `device`,
`browser`, `os`, `event`. Every response carries `meta` with the range,
timezone, interval, identity mode, whether unique visitors are daily, and
whether bots are included.

`DELETE /sessions/:sessionId` removes the visit, its pageviews and its analytics
events. Captures remain as historical markers; their timeline disappears when
the visit is gone. `DELETE /visitors/:visitorKey` does the same for every visit
with that key.

## Reprosteps

```text
GET /api/service/projects/:projectId/timelines
GET /api/service/projects/:projectId/timelines/summary
GET /api/service/projects/:projectId/timelines/tags
GET /api/service/projects/:projectId/timelines/:sessionId
```

These mirror the cookie-authenticated `/api/orgs/.../timelines` endpoints.

## ezweb workflow

1. On tenant creation, upsert the project:

   ```http
   PUT /api/service/projects/ezweb%3A42
   { "name": "Kowalski Podłogi", "timezone": "Europe/Warsaw",
     "allowedOrigins": ["https://kowalski-podlogi.pl"] }
   ```

2. Mint an ingest key once and store the plaintext in ezweb:

   ```http
   POST /api/service/projects/<projectId>/keys
   { "name": "production" }
   ```

3. Load the key into the generated site's `@tripcord/js` config.

4. Read `analytics/overview` and `sessions` for the tenant dashboard.

5. On tenant deletion, call `DELETE /api/service/projects/<projectId>`.

The service API does not enable CORS and never reads the `tripcord_session`
cookie. A browser session alone gets `401`; a service token cannot call the
cookie-authenticated `/api/orgs` routes.
