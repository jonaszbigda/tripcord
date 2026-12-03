import { randomId } from "../core/ids";
import type { CollectPageview } from "../core/types";
import type { AnalyticsQueue } from "./queue";
import type { AnalyticsSession } from "./session";

const DEFAULT_KEEP_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
];

export interface PageviewTrackerOptions {
  queue: AnalyticsQueue;
  session: AnalyticsSession;
  autoPageviews?: boolean;
  keepQueryParams?: string[];
  ignoreHashChanges?: boolean;
  now?: () => number;
  href?: () => string;
  title?: () => string;
}

export interface PageviewTracker {
  pageview(url?: string): void;
  dispose(): void;
}

/** Origin + path, keeping only attribution params; the server applies the same rules. */
export function sanitizeAnalyticsUrl(href: string, keepParams: string[] = DEFAULT_KEEP_PARAMS): string {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return href.slice(0, 2048);
    }
    const kept = new URLSearchParams();
    for (const name of keepParams) {
      const value = url.searchParams.get(name);
      if (value !== null) kept.set(name, value);
    }
    const query = kept.toString();
    return `${url.origin}${url.pathname || "/"}${query ? `?${query}` : ""}`.slice(0, 2048);
  } catch {
    return href.slice(0, 2048);
  }
}

/**
 * Sends pageviews on init, on SPA navigation and a duration update when the
 * page is hidden or the user moves on. The automatic hooks are fully removed by
 * dispose().
 */
export function createPageviewTracker(options: PageviewTrackerOptions): PageviewTracker {
  const now = options.now ?? Date.now;
  const currentHref = options.href ?? (() => location.href);
  const currentTitle = options.title ?? (() => document.title);
  const ignoreHashChanges = options.ignoreHashChanges ?? true;

  let firstPageview = true;
  let current: { id: string; url: string; startedAt: number } | undefined;
  let disposed = false;
  const originalPush = history.pushState.bind(history);
  const originalReplace = history.replaceState.bind(history);

  function enqueue(payload: CollectPageview): void {
    options.session.touch();
    options.queue.enqueuePageview(payload);
  }

  function sendDuration(): void {
    if (!current) return;
    enqueue({
      id: current.id,
      url: current.url,
      durationMs: Math.max(0, Math.round(now() - current.startedAt)),
    });
  }

  function pageview(url?: string): void {
    if (disposed) return;
    const raw = url ?? currentHref();
    const sanitized = sanitizeAnalyticsUrl(raw, options.keepQueryParams);
    if (current?.url === sanitized) {
      return;
    }
    sendDuration();
    const id = randomId();
    current = { id, url: sanitized, startedAt: now() };
    enqueue({
      id,
      url: sanitized,
      title: currentTitle(),
      referrer: firstPageview ? document.referrer || null : null,
      occurredAt: now(),
    });
    firstPageview = false;
  }

  function isHashOnlyChange(next: string): boolean {
    if (!ignoreHashChanges || !current) return false;
    try {
      const before = new URL(current.url, location.href);
      const after = new URL(next, location.href);
      return before.origin === after.origin && before.pathname === after.pathname && before.search === after.search;
    } catch {
      return false;
    }
  }

  function onNavigation(next: string): void {
    if (disposed) return;
    if (isHashOnlyChange(next)) {
      return;
    }
    pageview(next);
  }

  history.pushState = function (...args: Parameters<History["pushState"]>) {
    const result = originalPush(...args);
    onNavigation(location.href);
    return result;
  };
  history.replaceState = function (...args: Parameters<History["replaceState"]>) {
    const result = originalReplace(...args);
    onNavigation(location.href);
    return result;
  };
  const onPopState = () => onNavigation(location.href);
  const onPageHide = () => sendDuration();
  const onVisibility = () => {
    if (document.visibilityState === "hidden") sendDuration();
  };
  window.addEventListener("popstate", onPopState);
  window.addEventListener("pagehide", onPageHide);
  document.addEventListener("visibilitychange", onVisibility);

  if (options.autoPageviews ?? true) {
    pageview();
  }

  return {
    pageview,
    dispose() {
      disposed = true;
      history.pushState = originalPush;
      history.replaceState = originalReplace;
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
