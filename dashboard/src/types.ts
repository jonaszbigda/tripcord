// JSON shapes of the server's /api responses (dates arrive as ISO strings).

export type Role = "owner" | "member";

export interface AuthConfig {
  signup: "open" | "invite-only";
  bootstrapped: boolean;
  github: boolean;
  passwordReset: boolean;
  emailVerification: boolean;
}

export interface UserOrg {
  id: string;
  name: string;
  role: Role;
}

export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    hasPassword: boolean;
    githubConnected: boolean;
    /** False only while the server requires verification and it hasn't happened. */
    emailVerified: boolean;
  };
  orgs: UserOrg[];
}

export interface Project {
  id: string;
  orgId: string;
  name: string;
  externalId: string | null;
  timezone: string;
  retentionDays: number;
  analyticsEnabled: boolean;
  reprostepsEnabled: boolean;
  identityMode: "cookieless" | "persistent";
  allowedOrigins: string[];
  createdAt: string;
  updatedAt: string;
  activeKeyCount: number;
}

export interface CreatedProject {
  project: Omit<Project, "activeKeyCount">;
  key: string;
}

export interface ApiKey {
  id: string;
  projectId: string;
  prefix: string;
  name: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface CreatedApiKey {
  apiKey: ApiKey;
  key: string;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

export interface Invite {
  id: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
  /** null once the creator has deleted their account. */
  createdByName: string | null;
}

export interface InvitePreview {
  /** null for a signup invite, which creates a new account with its own org. */
  orgName: string | null;
  role: Role;
}

export type ReasonType = "error" | "unhandledrejection" | "manual";
export type Range = "24h" | "7d" | "30d";

export interface SessionRow {
  sessionId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  reasonTypes: ReasonType[];
  url: string | null;
  tags: string[];
  eventCount: number;
  captureCount: number;
  pageviewCount?: number;
  channel?: string | null;
  deviceType?: string | null;
}

export interface SessionPage {
  sessions: SessionRow[];
  nextCursor: string | null;
}

export interface VolumeBucket {
  start: string;
  error: number;
  unhandledrejection: number;
  manual: number;
}

export interface TopReason {
  key: string;
  type: ReasonType;
  name: string | null;
  message: string | null;
  count: number;
  lastSeen: string;
}

export interface TimelineSummary {
  projectHasTimelines: boolean;
  bucket: "hour" | "day";
  buckets: VolumeBucket[];
  topReasons: TopReason[];
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface TimelineEvent {
  id?: string;
  source?: string;
  timestamp: number;
  type: "custom" | "error" | "unhandledrejection" | "trace";
  name: string;
  data?: Record<string, unknown>;
}

export interface SessionCapture {
  id: string;
  receivedAt: string;
  occurredAt: string;
  reasonType: ReasonType;
  reason: { type: ReasonType; name?: string; message?: string; data?: Record<string, unknown> };
  meta: { url: string; userAgent: string; capturedAt: number };
  tags: string[];
}

export interface SessionDetail {
  session: {
    sessionId: string;
    firstSeenAt: string;
    lastSeenAt: string;
    url: string | null;
    tags: string[];
    events: TimelineEvent[];
  };
  captures: SessionCapture[];
}

export type AnalyticsRange = "24h" | "7d" | "30d" | "90d";

export interface AnalyticsMeta {
  range: string;
  timezone: string;
  interval: "hour" | "day";
  identityMode: "cookieless" | "persistent";
  uniqueVisitorsAreDaily: boolean;
  includeBots: boolean;
}

export interface AnalyticsTotals {
  pageviews: number;
  visitors: number;
  sessions: number;
  events: number;
  captures: number;
  bounceRate: number;
  avgDurationMs: number;
}

export interface AnalyticsSeriesPoint {
  start: string;
  pageviews: number;
  visitors: number;
  sessions: number;
}

export interface AnalyticsOverview {
  meta: AnalyticsMeta;
  totals: AnalyticsTotals;
  previous?: AnalyticsTotals;
  series: AnalyticsSeriesPoint[];
}

export interface PageRow {
  path: string;
  pageviews: number;
  visitors: number;
  entries: number;
  exits: number;
  bounceRate: number;
  avgDurationMs: number;
}

export interface SourceRow {
  channel: string;
  source: string | null;
  referrerHost: string | null;
  campaign: string | null;
  visitors: number;
  sessions: number;
  pageviews: number;
}

export interface AudienceRow {
  name: string;
  visitors: number;
  pageviews: number;
}

export interface AudienceReport {
  meta: AnalyticsMeta;
  devices: AudienceRow[];
  browsers: AudienceRow[];
  os: AudienceRow[];
  countries: AudienceRow[];
  languages: AudienceRow[];
}

export interface EventRow {
  name: string;
  count: number;
  uniqueSessions: number;
  lastSeen: string;
}

export interface VisitRow {
  sessionId: string;
  visitId: string;
  startedAt: string;
  lastSeenAt: string;
  durationMs: number;
  entryPath: string | null;
  exitPath: string | null;
  pageviewCount: number;
  customEventCount: number;
  captureCount: number;
  channel: string | null;
  source: string | null;
  referrerHost: string | null;
  deviceType: string | null;
  browser: string | null;
  os: string | null;
  country: string | null;
  isBot: boolean;
  isBounce: boolean;
  visitorKey: string | null;
}

export interface VisitPage {
  meta: AnalyticsMeta;
  sessions: VisitRow[];
  nextCursor: string | null;
}

export interface VisitDetail {
  visit: VisitRow;
  pageviews: Array<{
    id: string;
    path: string;
    url: string;
    title: string | null;
    referrer: string | null;
    occurredAt: string;
    durationMs: number | null;
  }>;
  events: Array<{ id: string; name: string; data: unknown; type: string; occurredAt: string }>;
  captures: Array<{
    id: string;
    reasonType: string;
    reason: unknown;
    meta: unknown;
    tags: string[];
    occurredAt: string;
    receivedAt: string;
  }>;
  timeline: TimelineEvent[];
}

export interface RealtimeReport {
  meta: AnalyticsMeta;
  activeVisitors: number;
  pageviews: number;
  paths: Array<{ path: string; visitors: number }>;
}

export interface ServiceToken {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreatedServiceToken {
  serviceToken: ServiceToken;
  token: string;
}

export interface AnalyticsFilters {
  range: AnalyticsRange;
  path?: string;
  channel?: string;
  source?: string;
  country?: string;
  device?: string;
  browser?: string;
  os?: string;
  event?: string;
  bots?: "exclude" | "include" | "only";
}
