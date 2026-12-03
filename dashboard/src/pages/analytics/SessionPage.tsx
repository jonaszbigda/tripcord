import { Link, useParams } from "react-router";
import { ApiError } from "../../api";
import { useAnalyticsSession } from "../../queries";
import type { TimelineEvent } from "../../types";
import { formatDateTime, formatDuration, formatOffset, formatRelative, safeHref } from "../../format";
import { ActivityIcon, ClockIcon, ListIcon } from "../../components/icons";
import { Card, CardTitle, ErrorText, Swatch } from "../../components/ui";

type Row =
  | { at: number; kind: "pageview"; path: string; url: string; title: string | null; durationMs: number | null }
  | { at: number; kind: "event"; name: string; type: string; data: unknown }
  | { at: number; kind: "capture"; name: string; reasonType: string }
  | { at: number; kind: "timeline"; event: TimelineEvent };

export function SessionPage() {
  const { orgId = "", projectId = "", sessionId = "" } = useParams();
  const query = useAnalyticsSession(orgId, projectId, sessionId);
  const back = `/orgs/${orgId}/projects/${projectId}/analytics/sessions`;
  const backLink = <Link to={back} className="text-sm text-muted hover:text-fg">← Sessions</Link>;

  if (query.error instanceof ApiError && query.error.status === 404) {
    return (
      <Card className="space-y-2">
        <h1 className="text-lg font-semibold">Session not found</h1>
        <p className="text-sm text-muted">It doesn't exist, or it has passed the retention period.</p>
        {backLink}
      </Card>
    );
  }
  if (!query.data) {
    return (
      <div className="space-y-4">
        {backLink}
        <ErrorText error={query.error} />
      </div>
    );
  }

  const { visit, pageviews, events, captures, timeline } = query.data;
  const rows: Row[] = [
    ...pageviews.map((row) => ({ at: Date.parse(row.occurredAt), kind: "pageview" as const, ...row })),
    ...events.map((row) => ({
      at: Date.parse(row.occurredAt),
      kind: "event" as const,
      name: row.name,
      type: row.type,
      data: row.data,
    })),
    ...captures.map((row) => ({
      at: Date.parse(row.occurredAt),
      kind: "capture" as const,
      name: [row.reason && (row.reason as { name?: string }).name, (row.reason as { message?: string }).message]
        .filter(Boolean)
        .join(": "),
      reasonType: row.reasonType,
    })),
    ...timeline.map((event) => ({ at: event.timestamp, kind: "timeline" as const, event })),
  ].sort((a, b) => a.at - b.at);
  const base = rows.length > 0 ? rows[rows.length - 1].at : Date.now();
  const href = safeHref(visit.entryPath ? `${location.origin}${visit.entryPath}` : "");

  return (
    <div className="space-y-6">
      {backLink}
      <header className="space-y-2">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span>{formatRelative(visit.startedAt)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDuration(visit.durationMs)}</span>
          <span aria-hidden="true">·</span>
          <span>{visit.pageviewCount} pageviews</span>
          {visit.isBot && <span className="rounded bg-amber/20 px-1.5 py-0.5 text-xs text-amber">bot</span>}
        </p>
        <h1 className="break-words font-mono text-2xl font-semibold tracking-tight">{visit.sessionId}</h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card className="space-y-4">
          <CardTitle icon={<ActivityIcon />}>Timeline</CardTitle>
          {rows.length === 0 && <p className="text-sm text-muted">No activity recorded in this session.</p>}
          <ol className="relative space-y-4 pl-6 before:absolute before:top-2 before:bottom-3 before:left-[5px] before:w-0.5 before:rounded-full before:bg-border">
            {rows.map((row, index) => (
              <li
                key={index}
                className={`relative text-sm before:absolute before:top-1.5 before:-left-6 before:size-3 before:rounded-full before:border-2 before:bg-bg ${
                  row.kind === "capture"
                    ? "before:border-amber"
                    : row.kind === "pageview"
                      ? "before:border-[var(--color-series-visitors)]"
                      : "before:border-accent/70"
                }`}
              >
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="w-16 shrink-0 font-mono text-xs tabular-nums text-muted">
                    {formatOffset(row.at - base)}
                  </span>
                  {row.kind === "pageview" && (
                    <>
                      <span className="text-xs text-muted">Pageview</span>
                      <span className="break-all font-medium">{row.path}</span>
                      {row.title && <span className="text-xs text-muted">{row.title}</span>}
                    </>
                  )}
                  {row.kind === "event" && (
                    <>
                      <span className="text-xs text-muted">{row.type === "trace" ? "Trace" : "Event"}</span>
                      <span className="break-words font-medium">{row.name}</span>
                    </>
                  )}
                  {row.kind === "capture" && (
                    <>
                      <span className="text-xs font-medium text-amber">Captured · {row.reasonType}</span>
                      <span className="break-words font-medium">{row.name || "—"}</span>
                    </>
                  )}
                  {row.kind === "timeline" && (
                    <>
                      <span className="text-xs text-muted">{row.event.type}</span>
                      <span className="break-words font-medium">{row.event.name}</span>
                    </>
                  )}
                </p>
                {row.kind === "event" && Boolean(row.data) && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-muted hover:text-fg">Data</summary>
                    <pre className="mt-1.5 overflow-x-auto rounded-lg border border-border bg-bg p-2.5 font-mono text-xs">
                      {JSON.stringify(row.data, null, 2)}
                    </pre>
                  </details>
                )}
                {row.kind === "pageview" && row.durationMs !== null && (
                  <p className="text-xs text-muted">On page for {formatDuration(row.durationMs)}</p>
                )}
              </li>
            ))}
          </ol>
        </Card>

        <aside className="space-y-6">
          <Card className="space-y-3">
            <CardTitle icon={<ListIcon />}>Details</CardTitle>
            <dl className="space-y-2 text-sm">
              <div><dt className="text-muted">Entry</dt><dd className="break-all">{visit.entryPath ?? "—"}</dd></div>
              <div><dt className="text-muted">Exit</dt><dd className="break-all">{visit.exitPath ?? "—"}</dd></div>
              <div><dt className="text-muted">Source</dt><dd>{visit.source ?? visit.channel ?? "—"}</dd></div>
              <div><dt className="text-muted">Device</dt><dd>{[visit.deviceType, visit.browser, visit.os].filter(Boolean).join(" · ") || "—"}</dd></div>
              <div><dt className="text-muted">Country</dt><dd>{visit.country ?? "—"}</dd></div>
              <div><dt className="text-muted">Visitor</dt><dd className="break-all font-mono text-xs">{visit.visitorKey ?? "cookieless"}</dd></div>
              <div><dt className="text-muted">Started</dt><dd>{formatDateTime(visit.startedAt)}</dd></div>
              <div><dt className="text-muted">Last seen</dt><dd>{formatDateTime(visit.lastSeenAt)}</dd></div>
              {href && <div><dt className="text-muted">Site</dt><dd><a href={href} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">Open</a></dd></div>}
            </dl>
          </Card>

          <Card className="space-y-3">
            <CardTitle icon={<ClockIcon />}>Counts</CardTitle>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Pageviews</dt><dd className="tabular-nums">{visit.pageviewCount}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Custom events</dt><dd className="tabular-nums">{visit.customEventCount}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Captures</dt><dd className="tabular-nums">{visit.captureCount}</dd></div>
            </dl>
            <Swatch color="var(--color-cat-1)" />
          </Card>
        </aside>
      </div>
    </div>
  );
}
