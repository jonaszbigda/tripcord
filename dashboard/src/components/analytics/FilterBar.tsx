import { useState } from "react";
import type { AnalyticsFilters } from "../../types";
import { Button } from "../ui";

const TEXT_FIELDS = [
  ["path", "Path"],
  ["channel", "Channel"],
  ["source", "Source"],
  ["country", "Country"],
  ["device", "Device"],
  ["browser", "Browser"],
  ["os", "OS"],
  ["event", "Event"],
] as const;

/** Filters are applied on submit so typing does not fire a request per keystroke. */
export function FilterBar({
  filters,
  onChange,
}: {
  filters: AnalyticsFilters;
  onChange: (filters: AnalyticsFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AnalyticsFilters>(filters);
  const active = TEXT_FIELDS.filter(([key]) => filters[key]).length + (filters.bots && filters.bots !== "exclude" ? 1 : 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          Filters{active > 0 ? ` (${active})` : ""}
        </Button>
        {active > 0 && (
          <Button variant="secondary" onClick={() => onChange({ ...filters, ...Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, undefined])), bots: undefined })}>
            Clear
          </Button>
        )}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted">
          Bots
          <select
            className="rounded-lg border border-border bg-bg px-2 py-1.5 text-fg"
            value={filters.bots ?? "exclude"}
            onChange={(event) => {
              const value = event.target.value;
              onChange({ ...filters, bots: value === "exclude" ? undefined : (value as "include" | "only") });
            }}
          >
            <option value="exclude">Excluded</option>
            <option value="include">Included</option>
            <option value="only">Only bots</option>
          </select>
        </label>
      </div>
      {open && (
        <form
          className="grid gap-3 rounded-xl border border-border/70 bg-raised/40 p-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            onChange(draft);
          }}
        >
          {TEXT_FIELDS.map(([key, label]) => (
            <label key={key} className="text-xs text-muted">
              {label}
              <input
                className="mt-1 w-full rounded-lg border border-border bg-bg px-2.5 py-1.5 text-sm text-fg outline-none focus:border-accent"
                value={draft[key] ?? ""}
                onChange={(event) => setDraft({ ...draft, [key]: event.target.value || undefined })}
              />
            </label>
          ))}
          <div className="flex items-end gap-2">
            <Button type="submit">Apply</Button>
            <Button variant="secondary" onClick={() => setDraft(filters)}>
              Reset
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
