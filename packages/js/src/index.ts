import { createTracer } from "./browser/createTracer";
import type { CreateTracerConfig } from "./browser/createTracer";
import type { CaptureOptions } from "./core/types";

export { createTracer };
export type { CreateTracerConfig } from "./browser/createTracer";
export type {
  TimelineEvent,
  TimelinePayload,
  TimelineReason,
  TimelineMeta,
  CaptureOptions,
  AnalyticsConfig,
  ReprostepsConfig,
  CollectContext,
  CollectEvent,
  CollectPageview,
  CollectPayload,
} from "./core/types";
export { sanitizeAnalyticsUrl } from "./analytics/pageview";
export { redact } from "./core/redact";

let defaultTracer: ReturnType<typeof createTracer> | undefined;

export function init(config: CreateTracerConfig): { dispose: () => void; flush: () => Promise<void> } {
  if (defaultTracer) {
    console.warn("[tripcord] init() called again — replacing the existing instance.");
    defaultTracer.dispose();
  }
  const instance = createTracer(config);
  defaultTracer = instance;
  return {
    dispose() {
      instance.dispose();
      if (defaultTracer === instance) {
        defaultTracer = undefined;
      }
    },
    flush() {
      return instance.flush();
    },
  };
}

export function track(name: string, data?: Record<string, unknown>): void {
  if (!defaultTracer) {
    console.warn("[tripcord] track() called before init().");
    return;
  }
  defaultTracer.track(name, data);
}

export function capture(name?: string, data?: Record<string, unknown>, options?: CaptureOptions): void {
  if (!defaultTracer) {
    console.warn("[tripcord] capture() called before init().");
    return;
  }
  defaultTracer.capture(name, data, options);
}

/** Replaces the tags every following timeline carries, until changed or cleared. */
export function setTags(tags: string[]): void {
  if (!defaultTracer) {
    console.warn("[tripcord] setTags() called before init().");
    return;
  }
  defaultTracer.setTags(tags);
}

export function clearTags(): void {
  if (!defaultTracer) {
    console.warn("[tripcord] clearTags() called before init().");
    return;
  }
  defaultTracer.clearTags();
}

/** Records a pageview manually, for routers that prefer explicit calls. */
export function pageview(url?: string): void {
  if (!defaultTracer) {
    console.warn("[tripcord] pageview() called before init().");
    return;
  }
  defaultTracer.pageview(url);
}

/** Flushes queued analytics; resolves even when analytics is disabled. */
export function flush(): Promise<void> {
  return defaultTracer?.flush() ?? Promise.resolve();
}

/** The session id analytics and captures share, or an empty string before init(). */
export function getSessionId(): string {
  return defaultTracer?.getSessionId() ?? "";
}
