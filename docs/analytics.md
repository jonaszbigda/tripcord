# Analytics

Tripcord has two lenses on the same session spine:

- **Analytics** — pageviews, visitors, sessions, sources, devices, countries and
  custom events. Aggregate, privacy-first, opt-in.
- **Reprosteps** — the bounded timeline that led to an error or a moment you
  marked. This is the original Tripcord lens.

Both live on the `visits` table. A visit holds the reprostep JSONB timeline
(max 500 events) and the dimensions analytics reports on. Normalized `pageviews`
and `events` tables sit beside it for fast reports.

## Project flags

Every project has two switches, both on by default on the server:

- `analyticsEnabled`
- `reprostepsEnabled`

The browser SDK is different: `analytics` defaults to **off**, so existing
integrations keep working unchanged until a project opts in.

## Collecting analytics

```ts
init({
  endpoint: "https://tripcord.example.com/v1/timeline",
  apiKey: "tpk_…",
  analytics: {
    enabled: true,
    autoPageviews: true,
    visitorIdentity: "cookieless",
    respectDoNotTrack: true,
  },
});
```

The SDK derives `/v1/collect` from the timeline endpoint. Pageviews are queued
and flushed in batches; `track()` sends an event to both lenses with the same
event id, and `capture()` flushes analytics before sending the reprostep
timeline. See the [`@tripcord/js` README](../packages/js/README.md) for config,
consent and SPA details.

## Identity

Cookieless by default:

- The server computes a daily HMAC visitor key from IP + user agent + project id
  using `VISITOR_HASH_SECRET`.
- The IP is used in memory and **never stored or logged**.
- Unique visitors are therefore **daily**. A 30-day report counts a person who
  returns on three days as three uniques. The API and dashboard say so in
  `meta.uniqueVisitorsAreDaily`.

`visitorIdentity: 'persistent'` lets a client send a random visitor id from
`localStorage`, but only after the host app has consent. The SDK does not decide
consent for you.

## What is collected

- Page URL: origin + path. Only `utm_*` and `ref` are kept for attribution.
- Referrer: origin + path.
- User-agent-derived browser, OS and device type; bot flag.
- Country: two-letter code from a trusted proxy header
  (`GEO_COUNTRY_HEADER`, default `cf-ipcountry`). No city, no coordinates.
- Custom events, and capture markers.
- Session timing, entry/exit path, pageview and event counts.

## What is never collected

- Raw IP addresses (no column, no log line, no response).
- Keystrokes, DOM snapshots or session replay.
- Cross-site tracking or third-party analytics scripts.
- Full URLs with arbitrary query strings or fragments.

Everything client-supplied is rendered as text. URLs become links only for
`http:`/`https:`; there is no `dangerouslySetInnerHTML`.

## Retention and erasure

`RETENTION_DAYS` defaults to **90** days for visits, pageviews, events and
captures. Each project can override it from 1 to 730 days. Staged reprostep
events keep the shorter `STAGING_TTL` (default 24h).

Cleanup deletes pageviews and events before their visit. Captures survive visit
pruning: they are historical markers with their own retention. Deleted data is
gone from the database immediately and from backups on the backup schedule.

The service API can erase one session (`DELETE /sessions/:sessionId`) or every
fact for a visitor key (`DELETE /visitors/:visitorKey`). See
[Service API](service-api.md).

## Bots and Do Not Track

Server-side bot detection uses `isbot`. Bots are stored with `is_bot = true` and
excluded from reports by default; `bots=include` or `bots=only` overrides it.

With `respectDoNotTrack`, the browser SDK disables analytics when
`navigator.doNotTrack === '1'` or `globalPrivacyControl === true`. Reprosteps and
error capture keep working.

## Scale

One Postgres instance, up to roughly 50 projects and 10M pageviews/month. No
ClickHouse, Redis, partitioning or rollups yet. The schema is ready for rollups
and partitioning later; revisit this threshold before crossing it.
