import type { CollectContext, CollectEvent, CollectPageview, CollectPayload } from "../core/types";

export interface AnalyticsQueueOptions {
  send: (payload: CollectPayload) => Promise<void>;
  sessionId: () => string;
  visitorKey: () => string | null;
  context: () => CollectContext;
  batchSize?: number;
  flushIntervalMs?: number;
  onPagehide?: boolean;
  now?: () => number;
}

export interface AnalyticsQueue {
  enqueuePageview(pageview: CollectPageview): void;
  enqueueEvent(event: CollectEvent): void;
  flush(): Promise<void>;
  dispose(): void;
  size(): number;
}

/**
 * An in-memory queue that batches pageviews and events. Failed sends are logged
 * and dropped: analytics must never break the host app or the reprostep path.
 */
export function createAnalyticsQueue(options: AnalyticsQueueOptions): AnalyticsQueue {
  const batchSize = options.batchSize ?? 20;
  const flushIntervalMs = options.flushIntervalMs ?? 5000;
  let pageviews: CollectPageview[] = [];
  let events: CollectEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function schedule(): void {
    if (timer === undefined && !disposed) {
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, flushIntervalMs);
    }
  }

  async function flush(): Promise<void> {
    clearTimer();
    if (pageviews.length === 0 && events.length === 0) {
      return;
    }
    const payload: CollectPayload = {
      sessionId: options.sessionId(),
      ...(options.visitorKey() ? { visitorKey: options.visitorKey() as string } : {}),
      ...(pageviews.length > 0 ? { pageviews } : {}),
      ...(events.length > 0 ? { events } : {}),
      context: options.context(),
    };
    pageviews = [];
    events = [];
    try {
      await options.send(payload);
    } catch (error) {
      console.warn("[tripcord] failed to send analytics:", error);
    }
  }

  const onHide = () => {
    void flush();
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") void flush();
  };
  if (options.onPagehide !== false && typeof window !== "undefined") {
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
  }

  return {
    enqueuePageview(pageview) {
      if (disposed) return;
      const existing = pageviews.find((row) => row.id === pageview.id);
      if (existing) {
        // A duration update reuses the pageview id; merge it instead of
        // counting the pageview twice.
        if (pageview.durationMs !== undefined) existing.durationMs = pageview.durationMs;
        return;
      }
      pageviews.push(pageview);
      schedule();
      if (pageviews.length + events.length >= batchSize) void flush();
    },
    enqueueEvent(event) {
      if (disposed) return;
      if (events.some((row) => row.id === event.id)) return;
      events.push(event);
      schedule();
      if (pageviews.length + events.length >= batchSize) void flush();
    },
    flush,
    dispose() {
      disposed = true;
      clearTimer();
      if (options.onPagehide !== false && typeof window !== "undefined") {
        window.removeEventListener("pagehide", onHide);
        document.removeEventListener("visibilitychange", onVisibility);
      }
    },
    size() {
      return pageviews.length + events.length;
    },
  };
}
