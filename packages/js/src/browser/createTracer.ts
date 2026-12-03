import { createTracer as createCoreTracer, type Tracer as CoreTracer } from "../core/tracer";
import { randomId } from "../core/ids";
import type { AnalyticsConfig, CaptureOptions, ReprostepsConfig, TimelineEvent } from "../core/types";
import { getOrCreateSessionId } from "./sessionId";
import { readBuffer, writeBuffer } from "./storage";
import { createSend } from "./transport";
import { attachErrorHooks, attachTraceAttributeListener } from "./hooks";
import { isBrowserEnvironment } from "./env";
import { pageUrl } from "./url";
import { createAnalyticsSession, type AnalyticsSession } from "../analytics/session";
import { getVisitorId, type VisitorIdentity } from "../analytics/visitor";
import { createAnalyticsQueue, type AnalyticsQueue } from "../analytics/queue";
import { createAnalyticsSend } from "../analytics/transport";
import { createPageviewTracker, type PageviewTracker } from "../analytics/pageview";

export interface CreateTracerConfig {
  endpoint: string;
  apiKey: string;
  /** Off by default. `true` uses the defaults; an object enables analytics. */
  analytics?: boolean | AnalyticsConfig;
  /** On by default. `false` disables the buffer, error hooks and capture. */
  reprosteps?: boolean | ReprostepsConfig;
  /** Defaults to `endpoint` with /v1/timeline replaced by /v1/collect. */
  analyticsEndpoint?: string;
  sessionId?: string;
  seedEvents?: TimelineEvent[];
  /** Legacy shorthand for `reprosteps.*`. */
  maxEvents?: number;
  persist?: boolean;
  captureErrors?: boolean;
  captureTraceAttribute?: boolean;
  /** What to send as the page URL. The analytics path applies its own allow-list. */
  sanitizeUrl?: (url: URL) => string;
}

export interface BrowserTracer {
  track(name: string, data?: Record<string, unknown>): void;
  capture(name?: string, data?: Record<string, unknown>, options?: CaptureOptions): void;
  pageview(url?: string): void;
  getSessionId(): string;
  flush(): Promise<void>;
  setTags(tags: string[]): void;
  clearTags(): void;
  dispose(): void;
}

interface NormalizedReprosteps {
  enabled: boolean;
  persist: boolean;
  maxEvents: number;
  captureErrors: boolean;
  captureTraceAttribute: boolean;
}

function normalizeAnalytics(value: boolean | AnalyticsConfig | undefined): AnalyticsConfig {
  if (value === true) return { enabled: true };
  if (value === false || value === undefined) return { enabled: false };
  return { enabled: true, ...value };
}

function normalizeReprosteps(config: CreateTracerConfig): NormalizedReprosteps {
  const value = config.reprosteps;
  const base: ReprostepsConfig = value === false ? { enabled: false } : value === true || value === undefined ? {} : value;
  return {
    enabled: base.enabled ?? true,
    persist: config.persist ?? base.persist ?? true,
    maxEvents: config.maxEvents ?? base.maxEvents ?? 50,
    captureErrors: config.captureErrors ?? base.captureErrors ?? true,
    captureTraceAttribute: config.captureTraceAttribute ?? base.captureTraceAttribute ?? true,
  };
}

function doNotTrack(): boolean {
  try {
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
  } catch {
    return false;
  }
}

function collectContext() {
  try {
    return {
      screen: typeof screen === "undefined" ? undefined : `${screen.width}x${screen.height}`,
      language: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  } catch {
    return {};
  }
}

export function createTracer(config: CreateTracerConfig): BrowserTracer {
  if (!isBrowserEnvironment()) {
    return {
      track() {},
      capture() {},
      pageview() {},
      getSessionId() {
        return config.sessionId ?? "";
      },
      flush: () => Promise.resolve(),
      setTags() {},
      clearTags() {},
      dispose() {},
    };
  }

  const analytics = normalizeAnalytics(config.analytics);
  const reprosteps = normalizeReprosteps(config);
  const respectDnt = analytics.respectDoNotTrack ?? true;
  const analyticsEnabled = analytics.enabled === true && !(respectDnt && doNotTrack());
  const visitorIdentity: VisitorIdentity = analytics.visitorIdentity ?? "cookieless";

  let analyticsSession: AnalyticsSession | undefined;
  if (analyticsEnabled) {
    analyticsSession = config.sessionId
      ? { getSessionId: () => config.sessionId as string, touch() {} }
      : createAnalyticsSession({
          timeoutMinutes: analytics.sessionTimeoutMinutes,
          storage: undefined,
        });
  }

  const sessionId =
    analyticsSession?.getSessionId() ??
    config.sessionId ??
    (reprosteps.persist ? getOrCreateSessionId() : randomId());

  const seedEvents = (reprosteps.persist ? readBuffer() : undefined) ?? config.seedEvents;
  const core: CoreTracer | undefined = reprosteps.enabled
    ? createCoreTracer({
        sessionId,
        maxEvents: reprosteps.maxEvents,
        seedEvents,
        source: "browser",
        send: createSend(config.endpoint, config.apiKey),
        getMeta: () => ({ url: pageUrl(location.href, config.sanitizeUrl), userAgent: navigator.userAgent }),
        onBufferChange: reprosteps.persist ? writeBuffer : undefined,
      })
    : undefined;

  let queue: AnalyticsQueue | undefined;
  let pageviews: PageviewTracker | undefined;
  if (analyticsEnabled && analyticsSession) {
    const visitorKey = getVisitorId(visitorIdentity);
    queue = createAnalyticsQueue({
      send: createAnalyticsSend(config.analyticsEndpoint ?? config.endpoint, config.apiKey),
      sessionId: () => analyticsSession?.getSessionId() ?? sessionId,
      visitorKey: () => visitorKey,
      context: collectContext,
      batchSize: analytics.batchSize,
      flushIntervalMs: analytics.flushIntervalMs,
    });
    pageviews = createPageviewTracker({
      queue,
      session: analyticsSession,
      autoPageviews: analytics.autoPageviews ?? true,
      keepQueryParams: analytics.keepQueryParams,
    });
  }

  const disposers: Array<() => void> = [];
  if (core) {
    if (reprosteps.captureErrors) {
      disposers.push(attachErrorHooks(core));
    }
    if (reprosteps.captureTraceAttribute) {
      disposers.push(attachTraceAttributeListener(core));
    }
  }

  return {
    track(name, data) {
      const event = core?.track(name, data);
      if (queue) {
        queue.enqueueEvent({
          id: event?.id ?? randomId(),
          name,
          data,
          occurredAt: event?.timestamp ?? Date.now(),
        });
        analyticsSession?.touch();
      }
    },
    capture(name, data, options) {
      if (queue) {
        void queue.flush();
      }
      if (!core) {
        console.warn("[tripcord] capture() called with reprosteps disabled; there is no timeline to send.");
        return;
      }
      core.capture(name, data, options);
    },
    pageview(url) {
      pageviews?.pageview(url);
    },
    getSessionId() {
      return analyticsSession?.getSessionId() ?? sessionId;
    },
    flush() {
      return queue?.flush() ?? Promise.resolve();
    },
    setTags(tags) {
      core?.setTags(tags);
    },
    clearTags() {
      core?.clearTags();
    },
    dispose() {
      pageviews?.dispose();
      queue?.dispose();
      disposers.forEach((dispose) => dispose());
    },
  };
}
