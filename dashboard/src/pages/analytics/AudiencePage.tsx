import { useState } from "react";
import { useParams } from "react-router";
import type { AnalyticsFilters, AnalyticsRange, AudienceRow } from "../../types";
import { formatNumber } from "../../format";
import { useAnalyticsAudience } from "../../queries";
import { DownloadIcon, UsersIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText } from "../../components/ui";
import { FilterBar } from "../../components/analytics/FilterBar";
import { RangePicker } from "../../components/analytics/RangePicker";
import { ReportTable } from "../../components/analytics/ReportTable";

const SECTIONS = [
  ["devices", "Devices"],
  ["browsers", "Browsers"],
  ["os", "Operating systems"],
  ["countries", "Countries"],
  ["languages", "Languages"],
] as const;

export function AudiencePage() {
  const { orgId = "", projectId = "" } = useParams();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [filters, setFilters] = useState<AnalyticsFilters>({ range });
  const query = { ...filters, range };
  const data = useAnalyticsAudience(orgId, projectId, query);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={(next) => { setRange(next); setFilters({ ...filters, range: next }); }} />
        <a
          href={`/api/orgs/${orgId}/projects/${projectId}/analytics/export?format=csv&report=audience&range=${range}`}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium hover:border-muted/50"
        >
          <DownloadIcon /> Export CSV
        </a>
      </div>
      <FilterBar filters={filters} onChange={(next) => { setFilters(next); setRange(next.range); }} />
      <ErrorText error={data.error} />
      <div className="grid gap-6 lg:grid-cols-2">
        {SECTIONS.map(([key, label]) => (
          <Card key={key} className="space-y-3">
            <CardTitle icon={<UsersIcon />}>{label}</CardTitle>
            <ReportTable<AudienceRow>
              caption={label}
              rows={(data.data?.[key] ?? []) as AudienceRow[]}
              rowKey={(row) => row.name}
              columns={[
                { key: "name", label: label.slice(0, -1), render: (row) => row.name },
                { key: "visitors", label: "Visitors", align: "right", render: (row) => formatNumber(row.visitors) },
                { key: "pageviews", label: "Pageviews", align: "right", render: (row) => formatNumber(row.pageviews) },
              ]}
            />
          </Card>
        ))}
      </div>
    </div>
  );
}
