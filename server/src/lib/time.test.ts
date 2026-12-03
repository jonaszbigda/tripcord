import { describe, expect, it } from "vitest";
import { intervalFor, isRange, isTimeZone, parseRange, previousRange } from "./time";

describe("parseRange", () => {
  it("defaults to 7d and accepts analytics ranges", () => {
    expect(parseRange(undefined)).toBe("7d");
    expect(parseRange("24h")).toBe("24h");
    expect(parseRange("90d")).toBe("90d");
  });

  it("rejects unknown ranges with a 400", () => {
    expect(() => parseRange("1y")).toThrowError("Invalid range");
    try {
      parseRange("1y");
    } catch (error) {
      expect((error as { statusCode: number }).statusCode).toBe(400);
    }
  });

  it("isRange narrows only known values", () => {
    expect(isRange("30d")).toBe(true);
    expect(isRange("12h")).toBe(false);
  });
});

describe("isTimeZone", () => {
  it("accepts IANA zones and rejects junk", () => {
    expect(isTimeZone("Europe/Warsaw")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Not/AZone")).toBe(false);
    expect(isTimeZone("'; DROP TABLE projects; --")).toBe(false);
  });
});

describe("previousRange", () => {
  it("returns the equally long window immediately before now", () => {
    const now = new Date("2026-05-10T12:00:00Z");
    expect(previousRange("24h", now)).toEqual({
      start: new Date("2026-05-08T12:00:00Z"),
      end: new Date("2026-05-09T12:00:00Z"),
    });
    expect(previousRange("7d", now)).toEqual({
      start: new Date("2026-04-26T12:00:00Z"),
      end: new Date("2026-05-03T12:00:00Z"),
    });
  });

  it("uses hourly buckets only for 24h", () => {
    expect(intervalFor("24h")).toBe("hour");
    expect(intervalFor("7d")).toBe("day");
    expect(intervalFor("90d")).toBe("day");
  });
});
