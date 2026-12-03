import { useLayoutEffect, useRef, useState } from "react";
import type { AnalyticsSeriesPoint } from "../../types";
import { Button, Swatch } from "../ui";
import { ChartFrame, MARGIN, chartGeometry } from "../charts/ChartFrame";
import { niceTicks } from "../charts/scale";

const FALLBACK_WIDTH = 640;
const SERIES = [
  { key: "pageviews", label: "Pageviews", color: "var(--color-series-pageviews, var(--color-accent))" },
  { key: "visitors", label: "Visitors", color: "var(--color-series-visitors, #5ea9ff)" },
  { key: "sessions", label: "Sessions", color: "var(--color-series-sessions, #3ddc84)" },
] as const;

type Metric = (typeof SERIES)[number]["key"];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (element.clientWidth > 0) setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function label(start: string, unit: "hour" | "day"): string {
  const date = new Date(start);
  return unit === "hour"
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function TimeSeriesChart({
  points,
  unit,
  metric,
  onMetricChange,
}: {
  points: AnalyticsSeriesPoint[];
  unit: "hour" | "day";
  metric: Metric;
  onMetricChange?: (metric: Metric) => void;
}) {
  const [showTable, setShowTable] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const peak = Math.max(0, ...points.map((point) => point[metric]));
  const ticks = niceTicks(peak);
  const g = chartGeometry(width, points.length, ticks[ticks.length - 1]);
  const color = SERIES.find((series) => series.key === metric)?.color ?? SERIES[0].color;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Metric">
          {SERIES.map((series) => (
            <button
              key={series.key}
              type="button"
              aria-pressed={metric === series.key}
              onClick={() => onMetricChange?.(series.key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition ${
                metric === series.key ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-fg"
              }`}
            >
              <Swatch color={series.color} />
              {series.label}
            </button>
          ))}
        </div>
        <Button variant="secondary" aria-pressed={showTable} onClick={() => setShowTable((shown) => !shown)}>
          {showTable ? "Show chart" : "Show table"}
        </Button>
      </div>

      <div ref={ref} className={showTable ? "hidden" : "relative"}>
        <ChartFrame
          width={width}
          geometry={g}
          ticks={ticks}
          labels={points.map((point) => label(point.start, unit))}
          label={`${metric} per ${unit}`}
          onHover={setHovered}
        >
          <path
            d={points.map((point, i) => `${i === 0 ? "M" : "L"}${g.cx(i)},${g.y(point[metric])}`).join("")}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {hovered !== null && points[hovered] && (
            <g>
              <line x1={g.cx(hovered)} x2={g.cx(hovered)} y1={0} y2={g.height} stroke="var(--color-muted)" strokeDasharray="3 3" />
              <circle cx={g.cx(hovered)} cy={g.y(points[hovered][metric])} r={4} fill={color} stroke="var(--color-surface)" strokeWidth={2} />
            </g>
          )}
        </ChartFrame>
        {hovered !== null && points[hovered] && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 z-10 rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-sm"
            style={{ left: MARGIN.left + g.cx(hovered) }}
          >
            <p className="font-medium">{label(points[hovered].start, unit)}</p>
            <p className="text-muted">
              {metric}: <span className="tabular-nums text-fg">{points[hovered][metric]}</span>
            </p>
          </div>
        )}
      </div>

      {showTable && (
        <table className="w-full text-[13px]">
          <caption className="sr-only">{metric} per {unit}</caption>
          <thead>
            <tr className="text-left text-muted">
              <th className="py-2 font-medium">{unit === "hour" ? "Hour" : "Day"}</th>
              <th className="text-right font-medium">Pageviews</th>
              <th className="text-right font-medium">Visitors</th>
              <th className="text-right font-medium">Sessions</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.start} className="border-t border-border">
                <td className="py-1.5">{label(point.start, unit)}</td>
                <td className="text-right tabular-nums">{point.pageviews}</td>
                <td className="text-right tabular-nums">{point.visitors}</td>
                <td className="text-right tabular-nums">{point.sessions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
