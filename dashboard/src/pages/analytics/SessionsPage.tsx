import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import type { AnalyticsFilters, AnalyticsRange, VisitRow } from "../../types";
import { formatDateTime, formatDuration, formatRelative, formatNumber } from "../../format";
import { useAnalyticsSessions } from "../../queries";
import { ActivityIcon } from "../../components/icons";
import { Button, Card, CardTitle, ErrorText } from "../../components/ui";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { ReportTable } from "../../components/analytics/ReportTable";

export function SessionsPage() {
  const { orgId = "", projectId = "" } = useParams();
  const [search] = useSearchParams();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({
    range,
    path: search.get("path") ?? undefined,
    event: search.get("event") ?? undefined,
  });
  const query = { ...filters, range };
  const data = useAnalyticsSessions(orgId, projectId, query, 50);
  const rows = data.data?.pages.flatMap((page) => page.sessions) ?? [];

  return (
    <div className="space-y-6">
      <RangePicker value={range} onChange={(next) => { setRange(next); setFilters({ ...filters, range: next }); }} />
      <FilterBar filters={filters} onChange={(next) => { setFilters(next); setRange(next.range); }} />
      <ErrorText error={data.error} />
      <Card className="space-y-3">
        <CardTitle icon={<ActivityIcon />}>Sessions</CardTitle>
        <ReportTable<VisitRow>
          caption="Analytics sessions"
          rows={rows}
          rowKey={(row) => row.sessionId}
          columns={[
            {
              key: "started",
              label: "Started",
              render: (row) => (
                <Link
                  to={`/orgs/${orgId}/projects/${projectId}/analytics/sessions/${encodeURIComponent(row.sessionId)}`}
                  className="text-accent hover:underline"
                  title={formatDateTime(row.startedAt)}
                >
                  {formatRelative(row.startedAt)}
                </Link>
              ),
            },
            { key: "duration", label: "Duration", align: "right", render: (row) => formatDuration(row.durationMs) },
            {
              key: "path",
              label: "Entry → exit",
              render: (row) => (
                <span className="block max-w-[22rem] truncate text-muted">
                  {row.entryPath ?? "—"} → {row.exitPath ?? "—"}
                </span>
              ),
            },
            { key: "pageviews", label: "PV", align: "right", render: (row) => formatNumber(row.pageviewCount) },
            { key: "events", label: "Events", align: "right", render: (row) => formatNumber(row.customEventCount) },
            { key: "captures", label: "Captures", align: "right", render: (row) => formatNumber(row.captureCount) },
            { key: "source", label: "Source", render: (row) => row.source ?? row.channel ?? "—" },
            { key: "device", label: "Device", render: (row) => row.deviceType ?? "—" },
            { key: "country", label: "Country", render: (row) => row.country ?? "—" },
            {
              key: "bot",
              label: "",
              render: (row) => (row.isBot ? <span className="rounded bg-amber/20 px-1.5 py-0.5 text-xs text-amber">bot</span> : null),
            },
          ]}
        />
        {data.hasNextPage && (
          <Button variant="secondary" onClick={() => void data.fetchNextPage()} disabled={data.isFetchingNextPage}>
            {data.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        )}
      </Card>
    </div>
  );
}
