import { Segmented } from "../ui";
import type { AnalyticsRange } from "../../types";

const RANGES: readonly (readonly [AnalyticsRange, string])[] = [
  ["24h", "24h"],
  ["7d", "7d"],
  ["30d", "30d"],
  ["90d", "90d"],
];

export function RangePicker({ value, onChange }: { value: AnalyticsRange; onChange: (range: AnalyticsRange) => void }) {
  return <Segmented label="Date range" options={RANGES} value={value} onChange={onChange} />;
}
