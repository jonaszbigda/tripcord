import { useState } from "react";
import { Link, useParams } from "react-router";
import {
  useAnalyticsAudience,
  useAnalyticsEvents,
  useAnalyticsOverview,
  useAnalyticsPages,
  useAnalyticsSessions,
  useAnalyticsSources,
  useProjects,
  useRealtime,
} from "../../queries";
import type { AnalyticsFilters, AnalyticsRange } from "../../types";
import {
  formatDuration,
  formatNumber,
  formatPercent,
  formatRelative,
  formatCompactNumber,
} from "../../format";
import { ActivityIcon, AlertIcon, BarChartIcon, ClockIcon, ListIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText } from "../../components/ui";
import { BarList } from "../../components/analytics/BarList";
import { AnalyticsEmptyState } from "../../components/analytics/EmptyState";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { StatCard } from "../../components/analytics/StatCard";
import { TimeSeriesChart } from "../../components/analytics/TimeSeriesChart";

export function OverviewPage() {
  const { orgId = "", projectId = "" } = useParams();
  const project = useProjects(orgId).data?.find((row) => row.id === projectId);
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({ range });
  const [metric, setMetric] = useState<"pageviews" | "visitors" | "sessions">("pageviews");

  const query = { ...filters, range };
  const overview = useAnalyticsOverview(orgId, projectId, query, true);
  const pages = useAnalyticsPages(orgId, projectId, query, 8);
  const sources = useAnalyticsSources(orgId, projectId, query);
  const audience = useAnalyticsAudience(orgId, projectId, query);
  const events = useAnalyticsEvents(orgId, projectId, query, 8);
  const sessions = useAnalyticsSessions(orgId, projectId, query, 8);
  const realtime = useRealtime(orgId, projectId);

  if (project && !project.analyticsEnabled) {
    return (
      <AnalyticsEmptyState title="Analytics is disabled for this project">
        Turn it on in project settings to start collecting pageviews.
      </AnalyticsEmptyState>
    );
  }

  const totals = overview.data?.totals;
  const previous = overview.data?.previous;
  const sessionRows = sessions.data?.pages.flatMap((page) => page.sessions) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker
          value={range}
          onChange={(next) => {
            setRange(next);
            setFilters((current) => ({ ...current, range: next }));
          }}
        />
        <p className="text-xs text-muted">
          {realtime.data ? `${realtime.data.activeVisitors} active now` : "Live"}
        </p>
      </div>
      <FilterBar
        filters={filters}
        onChange={(next) => {
          setFilters(next);
          setRange(next.range);
        }}
      />

      <ErrorText error={overview.error} />

      {overview.data && totals && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Visitors" value={formatNumber(totals.visitors)} previous={previous?.visitors} />
            <StatCard label="Pageviews" value={formatNumber(totals.pageviews)} previous={previous?.pageviews} />
            <StatCard label="Sessions" value={formatNumber(totals.sessions)} previous={previous?.sessions} />
            <StatCard label="Bounce rate" value={formatPercent(totals.bounceRate)} />
            <StatCard label="Avg. session" value={formatDuration(totals.avgDurationMs)} />
            <StatCard label="Custom events" value={formatNumber(totals.events)} previous={previous?.events} />
            <StatCard label="Captures" value={formatNumber(totals.captures)} previous={previous?.captures} />
            <StatCard
              label="Realtime"
              value={formatNumber(realtime.data?.activeVisitors ?? 0)}
              note="visitors in the last 5 minutes"
            />
          </div>

          {overview.data.meta.uniqueVisitorsAreDaily && (
            <p className="rounded-lg border border-border/70 bg-raised/40 px-3 py-2 text-xs text-muted">
              Unique visitors are counted daily (cookieless mode).
            </p>
          )}

          <Card className="space-y-4">
            <CardTitle icon={<BarChartIcon />}>Traffic</CardTitle>
            <TimeSeriesChart
              points={overview.data.series}
              unit={overview.data.meta.interval}
              metric={metric}
              onMetricChange={setMetric}
            />
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="space-y-3">
              <CardTitle icon={<ListIcon />}>Top pages</CardTitle>
              <BarList
                items={(pages.data?.pages ?? []).map((page) => ({
                  key: page.path,
                  label: page.path,
                  value: page.pageviews,
                  detail: `${formatNumber(page.visitors)} visitors`,
                }))}
              />
            </Card>
            <Card className="space-y-3">
              <CardTitle icon={<ActivityIcon />}>Top sources</CardTitle>
              <BarList
                items={(sources.data?.sources ?? []).slice(0, 8).map((source) => ({
                  key: `${source.channel}-${source.source ?? ""}`,
                  label: source.source ?? source.channel,
                  value: source.visitors,
                  detail: source.channel,
                }))}
              />
            </Card>
            <Card className="space-y-3">
              <CardTitle icon={<ClockIcon />}>Devices</CardTitle>
              <BarList
                items={(audience.data?.devices ?? []).map((row) => ({
                  key: row.name,
                  label: row.name,
                  value: row.visitors,
                }))}
              />
            </Card>
            <Card className="space-y-3">
              <CardTitle icon={<AlertIcon />}>Top events</CardTitle>
              <BarList
                items={(events.data?.events ?? []).map((event) => ({
                  key: event.name,
                  label: event.name,
                  value: event.count,
                  detail: `${formatCompactNumber(event.uniqueSessions)} sessions`,
                }))}
              />
            </Card>
          </div>

          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <CardTitle icon={<ListIcon />}>Recent sessions</CardTitle>
              <Link to={`/orgs/${orgId}/projects/${projectId}/analytics/sessions`} className="text-sm text-accent hover:underline">
                All sessions
              </Link>
            </div>
            {sessionRows.length === 0 ? (
              <p className="text-sm text-muted">No sessions in this range.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {sessionRows.map((session) => (
                  <li key={session.sessionId}>
                    <Link
                      to={`/orgs/${orgId}/projects/${projectId}/analytics/sessions/${encodeURIComponent(session.sessionId)}`}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:text-accent"
                    >
                      <span className="text-muted">{formatRelative(session.lastSeenAt)}</span>
                      <span className="truncate">{session.entryPath ?? "—"}</span>
                      <span className="text-muted">→ {session.exitPath ?? "—"}</span>
                      <span className="ml-auto text-xs text-muted">
                        {session.pageviewCount} pv · {formatDuration(session.durationMs)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {overview.data && totals && totals.pageviews === 0 && (
        <AnalyticsEmptyState title="No pageviews yet">
          Add `analytics: &#123; enabled: true &#125;` to your `@tripcord/js` config and reload the site.
        </AnalyticsEmptyState>
      )}
    </div>
  );
}
