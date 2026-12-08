# Tripcord

**Mark the moments that matter in your app. When one happens, Tripcord sends you the path that led there.**

This is the browser client for [Tripcord](https://github.com/jonaszbigda/tripcord).
You mark the steps worth recording in your own code
(`track("checkout.step", { step: "shipping" })`, or `data-trace="Sign up submit"` on
an element). Nothing is recorded unless you say so. The client keeps the recent
steps in the tab and sends nothing until a moment you care about happens:

- **Something breaks.** Uncaught errors and unhandled rejections are captured
  automatically, so you see what the user did before the bug.
- **Something you want to understand happens.** Call `capture("signup.completed")`
  at a checkout, a signup or an abandoned form, and see the path users took to get
  there, and how often it happens.

No noise, only signal: small payloads, and much easier to keep anonymized than a
tool that records everything by default, because you write every event.

The same client can also record opt-in, privacy-first analytics — pageviews,
visitors, sessions, sources, devices, countries and custom events. It is off by
default; see [Analytics](#analytics-opt-in) below.

## Status

This project is early and the idea itself is still being validated. Here's what
exists right now versus what's planned:

**Built, tested, working:**
- `@tripcord/js` — this browser client library. Framework-agnostic core, a browser
  adapter (DOM error hooks, `data-trace` click capture, `sessionStorage`-backed
  persistence that can be switched off, `fetch`-based delivery), a thin React `ErrorBoundary` adapter, and
  a Node client at `@tripcord/js/node`. TypeScript types, dual ESM/CJS build.
- An opt-in analytics mode in the browser client: pageviews, visitors, sessions,
  sources, devices, countries and custom events, cookieless by default and
  honoring Do Not Track and Global Privacy Control.
- A self-hostable server: the ingest API that receives captures, staged events
  and analytics batches, bakes each session's timeline, and a dashboard for
  browsing timelines, filtering by tag, reading analytics reports (overview,
  pages, sources, audience, events, sessions, realtime) and managing projects and
  API keys. It ships as a Docker image for amd64 and arm64.

**Not built yet:**
- Clients for platforms other than the browser and Node. Python, .NET, Go and
  anything else talk to the same REST API with `curl`-able HTTP.

The full design rationale — why breadcrumbs instead of session replay, why
`sessionStorage` over `localStorage`, why `fetch({ keepalive: true })` over
`sendBeacon`, and everything else — is written up in the
[client library design spec](https://github.com/jonaszbigda/tripcord/blob/main/docs/superpowers/specs/2026-09-22-repro-client-library-design.md).

## Install

```bash
npm i @tripcord/js
```

You need a Tripcord server to send timelines to. See
[Self-hosting](https://github.com/jonaszbigda/tripcord/blob/main/docs/self-hosting.md),
or use the hosted beta at [app.tripcord.dev](https://app.tripcord.dev).

## Quick start

```ts
import { init, track, capture } from "@tripcord/js";

init({
  endpoint: "https://tripcord.example.com/v1/timeline", // your server's PUBLIC_URL + /v1/timeline
  apiKey: "your-api-key", // from the project's Keys tab in the dashboard
});

// Explicit breadcrumbs
track("checkout.step", { step: "shipping" });

// Manual "something is wrong" trigger — also fires automatically on
// uncaught errors and unhandled promise rejections
capture("payment-declined", { code: "insufficient_funds" });
```

Or mark elements declaratively instead of writing a handler:

```html
<button data-trace="Sign up form submit">Sign up</button>
```

React error boundary, if you want captures wired into your component tree too:

```tsx
import { ErrorBoundary } from "@tripcord/js/react";

<ErrorBoundary fallback={<p>Something broke.</p>}>
  <App />
</ErrorBoundary>;
```

## Analytics (opt-in)

The same client can also record privacy-first analytics: pageviews, sessions,
visitors, sources, devices and custom events. It is **off by default**, so
existing integrations keep sending only reprosteps. It needs a Tripcord server
**0.5.0** or later, with analytics enabled for the project (on by default for new
projects).

```ts
import { init, track, capture, pageview, flush, getSessionId } from "@tripcord/js";

init({
  endpoint: "https://tripcord.example.com/v1/timeline",
  apiKey: "tpk_…",
  analytics: {
    enabled: true,
    autoPageviews: true,          // default when enabled
    visitorIdentity: "cookieless", // or "persistent" after consent
    respectDoNotTrack: true,       // default
  },
  reprosteps: { enabled: true, persist: true, maxEvents: 50 },
});

track("cta_click", { label: "hero" }); // analytics event + reprostep breadcrumb
await flush();                          // send the analytics queue now
const id = getSessionId();              // join server-side data to this session
```

- **Endpoint.** The collect endpoint is derived from `endpoint` by replacing a
  trailing `/v1/timeline` with `/v1/collect`. Pass `analyticsEndpoint` to
  override it.
- **Sessions and pageviews.** With `autoPageviews` on, one pageview is sent on
  init and one on each SPA navigation (`pushState`, `replaceState`, `popstate`).
  Hash-only changes are ignored. Call `pageview(url?)` for custom routers.
  `dispose()` restores the history methods and removes every listener.
- **Identity.** `cookieless` (default) stores no visitor id; the server derives
  a non-reversible daily key from IP + user agent. Unique visitors are therefore
  **daily**, not unique across a multi-day range. `persistent` stores a random
  id in `localStorage`; only use it after your app has consent. The SDK does not
  decide consent for you. `none` behaves like cookieless with no visitor id.
- **Storage.** Analytics needs a session id across page loads, so it keeps one in
  `sessionStorage` under `tripcord:session` (or memory when storage is blocked).
  `persist: false` only disables the reprostep buffer's storage; analytics is
  not affected. When analytics is off, nothing analytics-related is written.
- **DNT/GPC.** With `respectDoNotTrack` (default), `navigator.doNotTrack === "1"`
  or `globalPrivacyControl === true` disables analytics but leaves error
  capture and reprosteps working.
- **Failures.** A failed analytics request is logged and dropped; it never
  throws and never prevents a capture from being sent.
- **Analytics only.** `reprosteps: false` disables the buffer, error hooks and
  `capture()` (which becomes a warning); `track()` and pageviews still go to
  analytics.

### Server-side (Node)

`@tripcord/js/node` sends a backend's own breadcrumbs into the same session as
the browser's, so one timeline holds both. Point it at your server with the same
API key:

```ts
import { createTracer } from "@tripcord/js/node";

const tracer = createTracer({
  endpoint: "https://tripcord.example.com/v1/timeline",
  apiKey: "tpk_…",
  sessionId: req.sessionId,                          // any id; createSessionId() if you need one
  meta: { url: req.url, userAgent: req.headers["user-agent"] },
});

tracer.track("job.started", { jobId });              // staged to the server immediately
tracer.capture("job.failed", { reason });            // a moment: bakes the session
```

- By default (`stageEvents: true`) each `track()` is posted to `/v1/events` at
  once and held by the server, invisible until a capture bakes it. Set
  `stageEvents: false` to keep events in memory and ship them with `capture()`
  instead (the request-scoped style).
- `getSessionId()` and `getEvents()` let an SSR app serialize
  `{ sessionId, seedEvents }` into the page; the browser's `init({ sessionId,
  seedEvents })` then continues the same session. That's a fallback for a server
  that can't reach Tripcord — normally the server stages its own events and no
  seeding is needed.
- `await tracer.flush()` resolves once in-flight sends have settled.

Every event carries an `id` (so a re-sent buffer dedupes) and a `source`
(`"browser"` or `"server"`), shown as a colored chip in the dashboard.

### Tags

Tags say where in your app a timeline came from, so you can filter by area in the
dashboard. Set the active area once, and every timeline captured after that
carries it. That includes uncaught errors, which have no call site of their own:

```ts
import { setTags, clearTags, capture } from "@tripcord/js";

setTags(["checkout"]);          // e.g. when the checkout route mounts
capture("payment-declined", { code }, { tags: ["payments"] }); // adds to the scope
clearTags();                    // leaving the area
```

`<ErrorBoundary tags={["video_player"]}>` tags what that boundary catches.

Tags are trimmed and lowercased, and must match `^[a-z0-9][a-z0-9_.:-]{0,49}$`.
A timeline carries up to 10 of them. Invalid tags are dropped with a console
warning, never thrown.

**Upgrade the ingest server before you ship a client that sets tags.** An older
server rejects any payload with a `tags` field. A client that never sets tags
doesn't send the field and works with any server.

### Page URLs

Each timeline records the page it came from. By default that's the origin and
path only (`https://shop.example.com/checkout`). The query string and `#fragment`
are dropped, because they often carry tokens, emails or session ids. To keep
something you know is safe, pass `sanitizeUrl`:

```ts
init({
  endpoint: "…",
  apiKey: "…",
  // Keep ?step=, drop everything else.
  sanitizeUrl: (url) => {
    const step = url.searchParams.get("step");
    return `${url.origin}${url.pathname}${step ? `?step=${encodeURIComponent(step)}` : ""}`;
  },
});
```

If `sanitizeUrl` throws or doesn't return a string, the default is used and a
warning is logged.

### Without browser storage

By default the client keeps the session id and the recent events in
`sessionStorage`, so a timeline survives page loads within the tab. To store
nothing on the visitor's device (no cookies, no `sessionStorage`, no
`localStorage`), pass `persist: false`:

```ts
init({ endpoint: "…", apiKey: "…", persist: false });
```

The session id and the buffer then live in memory only. A full page load starts a
new session with an empty buffer, so this suits single-page apps and sites with
client-side navigation, where the page's JavaScript stays alive between routes.
An explicit `sessionId` and `seedEvents` still apply.

### Server compatibility

The client and the server are versioned independently. This table says which
server version each client feature needs:

| @tripcord/js | Needs server |
| --- | --- |
| 0.5.x, analytics mode | 0.5.0 or later |
| 0.4.x, `persist: false` | no server requirement of its own |
| 0.3.x and later, with the Node client or `id`/`source` | 0.4.0 or later |
| 0.2.x, with tags | 0.1.0 or later |
| 0.2.x, without tags | any |

The server always accepts older clients' payloads: the ingest schema only ever
gains optional fields.

## Development

```bash
npm install
npm test        # full suite (also rebuilds dist/ first)
npm run build    # tsup — ESM + CJS + .d.ts
npm run lint     # ESLint, including the core/browser boundary rule
npm run typecheck
```

`src/core/` is environment-agnostic (no `window`/`document`/browser globals — enforced
by an ESLint rule, not just convention). `src/browser/` is the DOM adapter and the
package's default entry point. `src/react/` is optional sugar.

## License

MIT — see [`LICENSE`](https://github.com/jonaszbigda/tripcord/blob/main/LICENSE).
