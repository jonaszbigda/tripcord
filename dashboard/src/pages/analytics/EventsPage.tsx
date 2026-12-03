import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { AnalyticsFilters, AnalyticsRange, EventRow } from "../../types";
import { formatNumber, formatRelative } from "../../format";
import { useAnalyticsEvents } from "../../queries";
import { DownloadIcon, ListIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText } from "../../components/ui";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { ReportTable } from "../../components/analytics/ReportTable";

export function EventsPage() {
  const { orgId = "", projectId = "" } = useParams();
  const navigate = useNavigate();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({ range });
  const query = { ...filters, range };
  const data = useAnalyticsEvents(orgId, projectId, query, 100);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={(next) => { setRange(next); setFilters({ ...filters, range: next }); }} />
        <a
          href={`/api/orgs/${orgId}/projects/${projectId}/analytics/export?format=csv&report=events&range=${range}`}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium hover:border-muted/50"
        >
          <DownloadIcon /> Export CSV
        </a>
      </div>
      <FilterBar filters={filters} onChange={(next) => { setFilters(next); setRange(next.range); }} />
      <ErrorText error={data.error} />
      <Card className="space-y-3">
        <CardTitle icon={<ListIcon />}>Events</CardTitle>
        <ReportTable<EventRow>
          caption="Custom events"
          rows={data.data?.events ?? []}
          rowKey={(row) => row.name}
          onRowClick={(row) => navigate(`/orgs/${orgId}/projects/${projectId}/analytics/sessions?event=${encodeURIComponent(row.name)}`)}
          columns={[
            { key: "name", label: "Event", render: (row) => row.name },
            { key: "count", label: "Count", align: "right", render: (row) => formatNumber(row.count) },
            { key: "sessions", label: "Sessions", align: "right", render: (row) => formatNumber(row.uniqueSessions) },
            { key: "last", label: "Last seen", align: "right", render: (row) => formatRelative(row.lastSeen) },
          ]}
        />
      </Card>
    </div>
  );
}
