export interface TimelineEvent {
  /** Stable dedupe key. Set by the client; optional so older senders still work. */
  id?: string;
  /** Where the event came from, e.g. "browser" or "server". */
  source?: string;
  timestamp: number;
  type: "custom" | "error" | "unhandledrejection" | "trace";
  name: string;
  data?: Record<string, unknown>;
}

export interface TimelineReason {
  type: "error" | "unhandledrejection" | "manual";
  message?: string;
  name?: string;
  data?: Record<string, unknown>;
}

export interface TimelineMeta {
  url: string;
  userAgent: string;
  capturedAt: number;
}

export interface TimelinePayload {
  sessionId: string;
  /** Client-chosen persistent visitor id; omitted in cookieless mode. */
  visitorKey?: string;
  reason: TimelineReason;
  events: TimelineEvent[];
  meta: TimelineMeta;
  /** Where the error happened; omitted when there are none. */
  tags?: string[];
}

export interface CaptureOptions {
  /** Added to the tracer's scope tags for this capture only. */
  tags?: string[];
}

export interface AnalyticsConfig {
  /** Default false: existing integrations stay reprostep-only. */
  enabled?: boolean;
  /** Queue a pageview on init and on SPA navigations. Default true when enabled. */
  autoPageviews?: boolean;
  /** A new session starts after this much inactivity. Default 30. */
  sessionTimeoutMinutes?: number;
  /** `persistent` needs host-app consent; the SDK does not decide consent. */
  visitorIdentity?: "cookieless" | "persistent" | "none";
  respectDoNotTrack?: boolean;
  batchSize?: number;
  flushIntervalMs?: number;
  /** Query params worth keeping for attribution. Defaults to utm_* + ref. */
  keepQueryParams?: string[];
}

export interface ReprostepsConfig {
  enabled?: boolean;
  persist?: boolean;
  maxEvents?: number;
  captureErrors?: boolean;
  captureTraceAttribute?: boolean;
}

export interface CollectPageview {
  id: string;
  url: string;
  title?: string;
  referrer?: string | null;
  occurredAt?: number;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export interface CollectEvent {
  id: string;
  name: string;
  data?: Record<string, unknown>;
  occurredAt?: number;
  type?: "custom" | "trace";
  tags?: string[];
}

export interface CollectContext {
  screen?: string;
  language?: string;
  timezone?: string;
}

export interface CollectPayload {
  sessionId: string;
  visitorKey?: string;
  pageviews?: CollectPageview[];
  events?: CollectEvent[];
  context?: CollectContext;
}
