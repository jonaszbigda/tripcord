import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { AnalyticsFilters, AnalyticsRange, PageRow } from "../../types";
import { formatDuration, formatNumber, formatPercent } from "../../format";
import { useAnalyticsPages } from "../../queries";
import { DownloadIcon, ListIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText } from "../../components/ui";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { ReportTable } from "../../components/analytics/ReportTable";

export function PagesPage() {
  const { orgId = "", projectId = "" } = useParams();
  const navigate = useNavigate();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({ range });
  const query = { ...filters, range };
  const data = useAnalyticsPages(orgId, projectId, query, 100);
  const exportHref = `/api/orgs/${orgId}/projects/${projectId}/analytics/export?format=csv&report=pages&range=${range}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={(next) => { setRange(next); setFilters({ ...filters, range: next }); }} />
        <a href={exportHref} className="inline-flex items-center gap-2 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium hover:border-muted/50">
          <DownloadIcon /> Export CSV
        </a>
      </div>
      <FilterBar filters={filters} onChange={(next) => { setFilters(next); setRange(next.range); }} />
      <ErrorText error={data.error} />
      <Card className="space-y-3">
        <CardTitle icon={<ListIcon />}>Pages</CardTitle>
        <ReportTable<PageRow>
          caption="Page performance"
          rows={data.data?.pages ?? []}
          rowKey={(row) => row.path}
          onRowClick={(row) => navigate(`/orgs/${orgId}/projects/${projectId}/analytics/sessions?path=${encodeURIComponent(row.path)}`)}
          columns={[
            { key: "path", label: "Path", render: (row) => <span className="break-all">{row.path}</span> },
            { key: "pageviews", label: "Pageviews", align: "right", render: (row) => formatNumber(row.pageviews) },
            { key: "visitors", label: "Visitors", align: "right", render: (row) => formatNumber(row.visitors) },
            { key: "entries", label: "Entries", align: "right", render: (row) => formatNumber(row.entries) },
            { key: "exits", label: "Exits", align: "right", render: (row) => formatNumber(row.exits) },
            { key: "bounce", label: "Bounce", align: "right", render: (row) => formatPercent(row.bounceRate) },
            { key: "avg", label: "Avg. time", align: "right", render: (row) => formatDuration(row.avgDurationMs) },
          ]}
        />
      </Card>
    </div>
  );
}
