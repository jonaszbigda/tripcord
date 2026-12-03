export interface BarItem {
  key: string;
  label: string;
  value: number;
  detail?: string;
  href?: string;
}

/** A ranked list with a proportional bar, never color-only. */
export function BarList({ items, empty = "No data yet.", onSelect }: { items: BarItem[]; empty?: string; onSelect?: (item: BarItem) => void }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted">{empty}</p>;
  }
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const content = (
          <>
            <span className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
              <span className="truncate" title={item.label}>
                {item.label}
              </span>
              <span className="shrink-0 tabular-nums text-muted">{item.value.toLocaleString()}</span>
            </span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-border/60">
              <span
                className="block h-full rounded-full bg-[linear-gradient(90deg,var(--color-accent),var(--color-amber))]"
                style={{ width: `${Math.max(2, (item.value / max) * 100)}%` }}
              />
            </span>
            {item.detail && <span className="mt-0.5 block text-xs text-muted">{item.detail}</span>}
          </>
        );
        return (
          <li key={item.key}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(item)} className="w-full rounded-md px-1 py-0.5 text-left hover:bg-raised/70">
                {content}
              </button>
            ) : item.href ? (
              <a href={item.href} className="block rounded-md px-1 py-0.5 hover:bg-raised/70">
                {content}
              </a>
            ) : (
              <div className="px-1 py-0.5">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
