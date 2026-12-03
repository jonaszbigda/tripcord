import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { filtersToParams, type TimelineFilters } from "./timelineFilters";
import type {
  AnalyticsFilters,
  AnalyticsOverview,
  AudienceReport,
  ApiKey,
  AuthConfig,
  Invite,
  Me,
  Member,
  Project,
  Range,
  Role,
  EventRow,
  PageRow,
  RealtimeReport,
  ServiceToken,
  SessionDetail,
  SessionPage,
  SourceRow,
  TagCount,
  TimelineSummary,
  VisitDetail,
  VisitPage,
} from "./types";

export const queryKeys = {
  config: ["auth-config"] as const,
  me: ["me"] as const,
  projects: (orgId: string) => ["orgs", orgId, "projects"] as const,
  keys: (orgId: string, projectId: string) => ["orgs", orgId, "projects", projectId, "keys"] as const,
  members: (orgId: string) => ["orgs", orgId, "members"] as const,
  invites: (orgId: string) => ["orgs", orgId, "invites"] as const,
  timelines: (orgId: string, projectId: string) => ["orgs", orgId, "projects", projectId, "sessions"] as const,
  analytics: (orgId: string, projectId: string) => ["orgs", orgId, "projects", projectId, "analytics"] as const,
  serviceTokens: (orgId: string) => ["orgs", orgId, "service-tokens"] as const,
};

export function useAuthConfig() {
  return useQuery({ queryKey: queryKeys.config, queryFn: () => api<AuthConfig>("GET", "/api/auth/config") });
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: () => api<Me>("GET", "/api/me") });
}

export function useProjects(orgId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.projects(orgId),
    queryFn: async () => (await api<{ projects: Project[] }>("GET", `/api/orgs/${orgId}/projects`)).projects,
    enabled,
  });
}

export function useKeys(orgId: string, projectId: string) {
  return useQuery({
    queryKey: queryKeys.keys(orgId, projectId),
    queryFn: async () =>
      (await api<{ keys: ApiKey[] }>("GET", `/api/orgs/${orgId}/projects/${projectId}/keys`)).keys,
  });
}

export function useMembers(orgId: string) {
  return useQuery({
    queryKey: queryKeys.members(orgId),
    queryFn: async () => (await api<{ members: Member[] }>("GET", `/api/orgs/${orgId}/members`)).members,
  });
}

/** Pending invites; only owners may list them, so pass `enabled: isOwner`. */
export function useInvites(orgId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.invites(orgId),
    queryFn: async () => (await api<{ invites: Invite[] }>("GET", `/api/orgs/${orgId}/invites`)).invites,
    enabled,
  });
}

/** The current user's role in the org, or undefined if they aren't a member. */
export function useOrgRole(orgId: string): Role | undefined {
  return useMe().data?.orgs.find((org) => org.id === orgId)?.role;
}

function timelinesPath(orgId: string, projectId: string, suffix = "", params?: URLSearchParams): string {
  const query = params?.toString();
  return `/api/orgs/${orgId}/projects/${projectId}/timelines${suffix}${query ? `?${query}` : ""}`;
}

/** The viewer's IANA time zone; the summary cuts days at its midnight. */
export function viewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function useSessions(orgId: string, projectId: string, filters: TimelineFilters) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.timelines(orgId, projectId), "list", filters],
    queryFn: ({ pageParam }) => {
      const params = filtersToParams(filters);
      if (pageParam) params.set("cursor", pageParam);
      return api<SessionPage>("GET", timelinesPath(orgId, projectId, "", params));
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

export function useTimelineSummary(orgId: string, projectId: string, filters: TimelineFilters) {
  const timeZone = viewerTimeZone();
  return useQuery({
    queryKey: [...queryKeys.timelines(orgId, projectId), "summary", filters, timeZone],
    queryFn: () => {
      const params = filtersToParams(filters);
      params.set("tz", timeZone);
      return api<TimelineSummary>("GET", timelinesPath(orgId, projectId, "/summary", params));
    },
  });
}

export function useTimelineTags(orgId: string, projectId: string, range: Range) {
  return useQuery({
    queryKey: [...queryKeys.timelines(orgId, projectId), "tags", range],
    queryFn: async () => {
      const params = range === "7d" ? undefined : new URLSearchParams({ range });
      return (await api<{ tags: TagCount[] }>("GET", timelinesPath(orgId, projectId, "/tags", params))).tags;
    },
  });
}

export function useSession(orgId: string, projectId: string, sessionId: string) {
  return useQuery({
    queryKey: [...queryKeys.timelines(orgId, projectId), "detail", sessionId],
    queryFn: () => api<SessionDetail>("GET", timelinesPath(orgId, projectId, `/${encodeURIComponent(sessionId)}`)),
  });
}


function analyticsParams(filters: AnalyticsFilters, extra: Record<string, string | number | boolean | undefined> = {}): URLSearchParams {
  const params = new URLSearchParams({ range: filters.range, tz: viewerTimeZone() });
  for (const [key, value] of Object.entries({ ...filters, ...extra })) {
    if (key === "range" || value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  return params;
}

function analyticsPath(
  orgId: string,
  projectId: string,
  suffix: string,
  filters: AnalyticsFilters,
  extra: Record<string, string | number | boolean | undefined> = {}
): string {
  return `/api/orgs/${orgId}/projects/${projectId}/analytics${suffix}?${analyticsParams(filters, extra)}`;
}

const ANALYTICS_STALE = 30_000;

export function useAnalyticsOverview(
  orgId: string,
  projectId: string,
  filters: AnalyticsFilters,
  compare: boolean,
  enabled = true
) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "overview", filters, compare],
    queryFn: () =>
      api<AnalyticsOverview>("GET", analyticsPath(orgId, projectId, "/overview", filters, { compare })),
    staleTime: ANALYTICS_STALE,
    enabled,
  });
}

export function useAnalyticsPages(orgId: string, projectId: string, filters: AnalyticsFilters, limit = 20) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "pages", filters, limit],
    queryFn: () => api<{ meta: AnalyticsOverview["meta"]; pages: PageRow[] }>("GET", analyticsPath(orgId, projectId, "/pages", filters, { limit })),
    staleTime: ANALYTICS_STALE,
  });
}

export function useAnalyticsSources(orgId: string, projectId: string, filters: AnalyticsFilters) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "sources", filters],
    queryFn: () =>
      api<{ meta: AnalyticsOverview["meta"]; sources: SourceRow[] }>("GET", analyticsPath(orgId, projectId, "/sources", filters)),
    staleTime: ANALYTICS_STALE,
  });
}

export function useAnalyticsAudience(orgId: string, projectId: string, filters: AnalyticsFilters) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "audience", filters],
    queryFn: () => api<AudienceReport>("GET", analyticsPath(orgId, projectId, "/audience", filters)),
    staleTime: ANALYTICS_STALE,
  });
}

export function useAnalyticsEvents(orgId: string, projectId: string, filters: AnalyticsFilters, limit = 20) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "events", filters, limit],
    queryFn: () =>
      api<{ meta: AnalyticsOverview["meta"]; events: EventRow[] }>(
        "GET",
        analyticsPath(orgId, projectId, "/events", filters, { limit })
      ),
    staleTime: ANALYTICS_STALE,
  });
}

export function useRealtime(orgId: string, projectId: string) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "realtime"],
    queryFn: () => api<RealtimeReport>("GET", `/api/orgs/${orgId}/projects/${projectId}/analytics/realtime`),
    refetchInterval: 15_000,
    staleTime: 5_000,
  });
}

export function useAnalyticsSessions(orgId: string, projectId: string, filters: AnalyticsFilters, limit = 50) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "sessions", filters, limit],
    queryFn: ({ pageParam }) =>
      api<VisitPage>(
        "GET",
        analyticsPath(orgId, projectId, "/sessions", filters, {
          limit,
          ...(pageParam ? { cursor: pageParam } : {}),
        })
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: ANALYTICS_STALE,
  });
}

export function useAnalyticsSession(orgId: string, projectId: string, sessionId: string) {
  return useQuery({
    queryKey: [...queryKeys.analytics(orgId, projectId), "session", sessionId],
    queryFn: () =>
      api<VisitDetail>(
        "GET",
        `/api/orgs/${orgId}/projects/${projectId}/analytics/sessions/${encodeURIComponent(sessionId)}`
      ),
    staleTime: ANALYTICS_STALE,
  });
}

export function useServiceTokens(orgId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.serviceTokens(orgId),
    queryFn: async () =>
      (await api<{ tokens: ServiceToken[] }>("GET", `/api/orgs/${orgId}/service-tokens`)).tokens,
    enabled,
  });
}
