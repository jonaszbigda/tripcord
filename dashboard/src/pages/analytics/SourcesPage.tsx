import { useState } from "react";
import { useParams } from "react-router";
import type { AnalyticsFilters, AnalyticsRange, SourceRow } from "../../types";
import { formatNumber } from "../../format";
import { useAnalyticsSources } from "../../queries";
import { DownloadIcon, ListIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText } from "../../components/ui";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { ReportTable } from "../../components/analytics/ReportTable";

export function SourcesPage() {
  const { orgId = "", projectId = "" } = useParams();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({ range });
  const query = { ...filters, range };
  const data = useAnalyticsSources(orgId, projectId, query);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={(next) => { setRange(next); setFilters({ ...filters, range: next }); }} />
        <a
          href={`/api/orgs/${orgId}/projects/${projectId}/analytics/export?format=csv&report=sources&range=${range}`}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium hover:border-muted/50"
        >
          <DownloadIcon /> Export CSV
        </a>
      </div>
      <FilterBar filters={filters} onChange={(next) => { setFilters(next); setRange(next.range); }} />
      <ErrorText error={data.error} />
      <Card className="space-y-3">
        <CardTitle icon={<ListIcon />}>Sources</CardTitle>
        <ReportTable<SourceRow>
          caption="Traffic sources"
          rows={data.data?.sources ?? []}
          rowKey={(row) => `${row.channel}-${row.source ?? ""}-${row.campaign ?? ""}`}
          columns={[
            { key: "channel", label: "Channel", render: (row) => row.channel },
            { key: "source", label: "Source", render: (row) => row.source ?? "—" },
            { key: "referrer", label: "Referrer", render: (row) => row.referrerHost ?? "—" },
            { key: "campaign", label: "Campaign", render: (row) => row.campaign ?? "—" },
            { key: "visitors", label: "Visitors", align: "right", render: (row) => formatNumber(row.visitors) },
            { key: "sessions", label: "Sessions", align: "right", render: (row) => formatNumber(row.sessions) },
            { key: "pageviews", label: "Pageviews", align: "right", render: (row) => formatNumber(row.pageviews) },
          ]}
        />
      </Card>
    </div>
  );
}
