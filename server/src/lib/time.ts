export const RANGES = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
} as const;

export type Range = keyof typeof RANGES;

const RANGE_MS: Record<Range, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "90d": 90 * 24 * 60 * 60 * 1000,
};

export function isRange(value: string): value is Range {
  return Object.prototype.hasOwnProperty.call(RANGES, value);
}

/** Defaults to 7d; an unknown value is a 400, handled by Fastify's error handler. */
export function parseRange(value: string | undefined): Range {
  if (value === undefined) {
    return "7d";
  }
  if (!isRange(value)) {
    throw Object.assign(new Error("Invalid range"), { statusCode: 400 });
  }
  return value;
}

const TIME_ZONE_SHAPE = /^[A-Za-z0-9_+\-/]{1,64}$/;

// Intl validates against the same IANA database Postgres uses. The shape check
// keeps anything else (POSIX zone strings, SQL) away from AT TIME ZONE.
export function isTimeZone(value: string): boolean {
  if (!TIME_ZONE_SHAPE.test(value)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function intervalFor(range: Range): "hour" | "day" {
  return range === "24h" ? "hour" : "day";
}

/** The equally long window immediately before the current one. */
export function previousRange(range: Range, now: Date = new Date()): { start: Date; end: Date } {
  const duration = RANGE_MS[range];
  const end = new Date(now.getTime() - duration);
  return { start: new Date(end.getTime() - duration), end };
}

export function rangeDurationMs(range: Range): number {
  return RANGE_MS[range];
}
