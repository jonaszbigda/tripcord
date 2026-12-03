/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPageviewTracker } from "./pageview";
import type { AnalyticsQueue } from "./queue";
import type { AnalyticsSession } from "./session";
import type { CollectEvent, CollectPageview } from "../core/types";

function fakeQueue() {
  const pageviews: CollectPageview[] = [];
  const events: CollectEvent[] = [];
  const queue: AnalyticsQueue = {
    enqueuePageview: (pageview) => void pageviews.push({ ...pageview }),
    enqueueEvent: (event) => void events.push(event),
    flush: () => Promise.resolve(),
    dispose: () => undefined,
    size: () => pageviews.length + events.length,
  };
  return { queue, pageviews, events };
}

const session: AnalyticsSession = { getSessionId: () => "session", touch: () => undefined };

describe("pageview tracker", () => {
  beforeEach(() => {
    history.replaceState(null, "", "/start");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends one pageview on init and another on pushState", () => {
    const { queue, pageviews } = fakeQueue();
    const tracker = createPageviewTracker({ queue, session });
    expect(pageviews).toHaveLength(1);
    expect(pageviews[0]).toMatchObject({ url: `${location.origin}/start`, title: document.title });

    history.pushState(null, "", "/pricing?utm_source=news&secret=x");
    expect(pageviews).toHaveLength(3); // duration of /start + the new pageview
    expect(pageviews[2]).toMatchObject({ url: `${location.origin}/pricing?utm_source=news` });
    tracker.dispose();
  });

  it("ignores hash-only changes and handles popstate", () => {
    const { queue, pageviews } = fakeQueue();
    const tracker = createPageviewTracker({ queue, session });
    history.pushState(null, "", "/start#section");
    expect(pageviews).toHaveLength(1);

    history.pushState(null, "", "/next");
    expect(pageviews).toHaveLength(3);
    tracker.dispose();
  });

  it("sends a duration update with the same pageview id on pagehide", () => {
    const { queue, pageviews } = fakeQueue();
    const tracker = createPageviewTracker({ queue, session });
    window.dispatchEvent(new Event("pagehide"));
    expect(pageviews.at(-1)).toMatchObject({ id: pageviews[0].id, durationMs: expect.any(Number) });
    tracker.dispose();
  });

  it("restores history and removes listeners on dispose", () => {
    const { queue, pageviews } = fakeQueue();
    const tracker = createPageviewTracker({ queue, session });
    tracker.dispose();
    history.pushState(null, "", "/after");
    expect(pageviews).toHaveLength(1);
  });

  it("supports manual pageviews and skips duplicates of the current URL", () => {
    const { queue, pageviews } = fakeQueue();
    const tracker = createPageviewTracker({ queue, session, autoPageviews: false });
    expect(pageviews).toHaveLength(0);
    tracker.pageview("/manual");
    tracker.pageview("/manual");
    expect(pageviews).toHaveLength(1);
    tracker.dispose();
  });
});
