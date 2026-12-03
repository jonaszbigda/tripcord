import type { ReactNode } from "react";
import { formatDelta } from "../../format";

export function Delta({ current, previous }: { current: number; previous: number | undefined }) {
  const text = formatDelta(current, previous);
  if (previous === undefined) return null;
  const positive = current >= previous;
  return (
    <span className={`text-xs font-medium tabular-nums ${previous === 0 ? "text-muted" : positive ? "text-ok" : "text-danger"}`}>
      {text}
    </span>
  );
}

export function StatCard({
  label,
  value,
  previous,
  note,
  icon,
}: {
  label: string;
  value: string;
  previous?: number;
  note?: string;
  icon?: ReactNode;
}) {
  const numeric = Number(value.replace(/[^0-9.-]/g, ""));
  return (
    <div className="rounded-xl border border-border/70 bg-raised/50 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted uppercase">
        {icon}
        {label}
      </p>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        {previous !== undefined && <Delta current={numeric} previous={previous} />}
      </p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}
