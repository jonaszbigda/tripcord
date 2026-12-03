import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ME, ORG_ID } from "../../test/fixtures";
import { mockApi, renderApp, type ApiCall, type MockHandler } from "../../test/utils";
import type { AnalyticsMeta, AnalyticsOverview, Project } from "../../types";

const PROJECT: Project = {
  id: "proj-1",
  orgId: ORG_ID,
  name: "web",
  externalId: null,
  timezone: "UTC",
  retentionDays: 90,
  analyticsEnabled: true,
  reprostepsEnabled: true,
  identityMode: "cookieless",
  allowedOrigins: [],
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  activeKeyCount: 1,
};

const META: AnalyticsMeta = {
  range: "7d",
  timezone: "UTC",
  interval: "day",
  identityMode: "cookieless",
  uniqueVisitorsAreDaily: true,
  includeBots: false,
};

const OVERVIEW: AnalyticsOverview = {
  meta: META,
  totals: {
    pageviews: 120,
    visitors: 40,
    sessions: 50,
    events: 12,
    captures: 2,
    bounceRate: 0.4,
    avgDurationMs: 65_000,
  },
  previous: {
    pageviews: 100,
    visitors: 35,
    sessions: 45,
    events: 10,
    captures: 1,
    bounceRate: 0.5,
    avgDurationMs: 60_000,
  },
  series: [
    { start: "2026-09-01T00:00:00.000000Z", pageviews: 60, visitors: 20, sessions: 25 },
    { start: "2026-09-02T00:00:00.000000Z", pageviews: 60, visitors: 20, sessions: 25 },
  ],
};

const BASE = `/api/orgs/${ORG_ID}/projects/proj-1`;
const ANALYTICS = `${BASE}/analytics`;

function handlers(extra: Record<string, MockHandler> = {}): Record<string, MockHandler> {
  return {
    "GET /api/me": { body: ME },
    [`GET /api/orgs/${ORG_ID}/projects`]: { body: { projects: [PROJECT] } },
    [`GET ${ANALYTICS}/overview`]: { body: OVERVIEW },
    [`GET ${ANALYTICS}/pages`]: {
      body: {
        meta: META,
        pages: [{ path: "/pricing", pageviews: 40, visitors: 20, entries: 10, exits: 12, bounceRate: 0.2, avgDurationMs: 30_000 }],
      },
    },
    [`GET ${ANALYTICS}/sources`]: {
      body: { meta: META, sources: [{ channel: "organic", source: "google", referrerHost: "google.com", campaign: null, visitors: 20, sessions: 22, pageviews: 40 }] },
    },
    [`GET ${ANALYTICS}/audience`]: {
      body: {
        meta: META,
        devices: [{ name: "desktop", visitors: 30, pageviews: 90 }],
        browsers: [{ name: "Chrome", visitors: 30, pageviews: 90 }],
        os: [{ name: "Linux", visitors: 20, pageviews: 60 }],
        countries: [{ name: "PL", visitors: 25, pageviews: 70 }],
        languages: [{ name: "pl", visitors: 25, pageviews: 70 }],
      },
    },
    [`GET ${ANALYTICS}/events`]: {
      body: { meta: META, events: [{ name: "cta_click", count: 12, uniqueSessions: 8, lastSeen: "2026-09-02T00:00:00.000Z" }] },
    },
    [`GET ${ANALYTICS}/realtime`]: { body: { meta: META, activeVisitors: 3, pageviews: 4, paths: [{ path: "/live", visitors: 3 }] } },
    [`GET ${ANALYTICS}/sessions`]: {
      body: {
        meta: META,
        sessions: [
          {
            sessionId: "s1",
            visitId: "v1",
            startedAt: "2026-09-01T10:00:00.000Z",
            lastSeenAt: "2026-09-01T10:05:00.000Z",
            durationMs: 300_000,
            entryPath: "/",
            exitPath: "/checkout",
            pageviewCount: 2,
            customEventCount: 1,
            captureCount: 0,
            channel: "organic",
            source: "google",
            referrerHost: "google.com",
            deviceType: "desktop",
            browser: "Chrome",
            os: "Linux",
            country: "PL",
            isBot: false,
            isBounce: false,
            visitorKey: "va",
          },
        ],
        nextCursor: null,
      },
    },
    [`GET ${ANALYTICS}/sessions/s1`]: {
      body: {
        visit: {
          sessionId: "s1",
          visitId: "v1",
          startedAt: "2026-09-01T10:00:00.000Z",
          lastSeenAt: "2026-09-01T10:05:00.000Z",
          durationMs: 300_000,
          entryPath: "/",
          exitPath: "/checkout",
          pageviewCount: 2,
          customEventCount: 1,
          captureCount: 0,
          channel: "organic",
          source: "google",
          referrerHost: "google.com",
          deviceType: "desktop",
          browser: "Chrome",
          os: "Linux",
          country: "PL",
          isBot: false,
          isBounce: false,
          visitorKey: "va",
        },
        pageviews: [
          { id: "p1", path: "/", url: "https://x.test/", title: "Home", referrer: null, occurredAt: "2026-09-01T10:00:00.000Z", durationMs: 1000 },
        ],
        events: [{ id: "e1", name: "cta_click", data: { label: "hero" }, type: "custom", occurredAt: "2026-09-01T10:01:00.000Z" }],
        captures: [],
        timeline: [],
      },
    },
    ...extra,
  };
}

function paths(calls: ApiCall[]): string[] {
  return calls.map((call) => call.path);
}

describe("analytics dashboard", () => {
  it("renders the overview, daily-unique note and a chart table fallback", async () => {
    mockApi(handlers());
    renderApp(`/orgs/${ORG_ID}/projects/proj-1/analytics`);

    expect(await screen.findByText("120")).toBeInTheDocument();
    expect(screen.getByText(/Unikalni odwiedzający są liczeni dziennie/)).toBeInTheDocument();
    expect(screen.getByText("/pricing")).toBeInTheDocument();
    expect(screen.getByText("cta_click")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show table" }));
    expect(screen.getAllByText("Pageviews").length).toBeGreaterThan(0);
  });

  it("renders empty analytics without errors", async () => {
    mockApi(
      handlers({
        [`GET ${ANALYTICS}/overview`]: {
          body: {
            ...OVERVIEW,
            totals: { pageviews: 0, visitors: 0, sessions: 0, events: 0, captures: 0, bounceRate: 0, avgDurationMs: 0 },
            previous: undefined,
            series: [],
          },
        },
        [`GET ${ANALYTICS}/pages`]: { body: { meta: META, pages: [] } },
        [`GET ${ANALYTICS}/sources`]: { body: { meta: META, sources: [] } },
        [`GET ${ANALYTICS}/audience`]: { body: { ...handlers()[`GET ${ANALYTICS}/audience`], meta: META } },
        [`GET ${ANALYTICS}/events`]: { body: { meta: META, events: [] } },
        [`GET ${ANALYTICS}/sessions`]: { body: { meta: META, sessions: [], nextCursor: null } },
      })
    );
    renderApp(`/orgs/${ORG_ID}/projects/proj-1/analytics`);
    expect(await screen.findByText("No pageviews yet")).toBeInTheDocument();
  });

  it("changes range and requests the new data", async () => {
    const calls = mockApi(handlers());
    renderApp(`/orgs/${ORG_ID}/projects/proj-1/analytics/pages`);
    expect(await screen.findByText("/pricing")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "30d" }));
    await waitFor(() => expect(paths(calls).some((path) => path.includes("range=30d") && path.includes("/pages"))).toBe(true));
  });

  it("renders a session detail with pageviews, events and captures", async () => {
    mockApi(handlers());
    renderApp(`/orgs/${ORG_ID}/projects/proj-1/analytics/sessions/s1`);
    expect(await screen.findByRole("heading", { name: "s1" })).toBeInTheDocument();
    expect(screen.getByText("Pageview")).toBeInTheDocument();
    expect(screen.getByText("cta_click")).toBeInTheDocument();
  });
});
