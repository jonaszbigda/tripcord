import { describe, expect, it } from "vitest";
import { countryFromHeaders } from "./geo";
import { dailyVisitorKey } from "./visitor-key";

describe("countryFromHeaders", () => {
  it("reads and uppercases a two-letter country", () => {
    expect(countryFromHeaders({ "cf-ipcountry": "pl" }, "cf-ipcountry")).toBe("PL");
  });

  it("accepts the first value of a repeated header", () => {
    expect(countryFromHeaders({ "cf-ipcountry": ["de", "us"] }, "cf-ipcountry")).toBe("DE");
  });

  it("ignores unknown, anonymous and non-country values", () => {
    for (const value of ["XX", "T1", "A1", "A2", "O1", "POL", "1", ""]) {
      expect(countryFromHeaders({ "cf-ipcountry": value }, "cf-ipcountry")).toBeNull();
    }
    expect(countryFromHeaders({}, "cf-ipcountry")).toBeNull();
    expect(countryFromHeaders({ "cf-ipcountry": "PL" }, "")).toBeNull();
  });
});

describe("dailyVisitorKey", () => {
  const base = {
    secret: "s3cret",
    projectId: "p1",
    ip: "203.0.113.5",
    userAgent: "test-agent",
    date: new Date("2026-05-01T12:00:00Z"),
  };

  it("is stable within a day and changes across days", () => {
    const same = dailyVisitorKey({ ...base, date: new Date("2026-05-01T23:59:59Z") });
    const next = dailyVisitorKey({ ...base, date: new Date("2026-05-02T00:00:00Z") });
    expect(dailyVisitorKey(base)).toBe(same);
    expect(next).not.toBe(same);
  });

  it("changes with the project, IP, UA and secret but never contains them", () => {
    const key = dailyVisitorKey(base);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(base.ip);
    expect(dailyVisitorKey({ ...base, projectId: "p2" })).not.toBe(key);
    expect(dailyVisitorKey({ ...base, ip: "203.0.113.6" })).not.toBe(key);
    expect(dailyVisitorKey({ ...base, userAgent: "other" })).not.toBe(key);
    expect(dailyVisitorKey({ ...base, secret: "other" })).not.toBe(key);
  });
});
