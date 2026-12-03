import { describe, expect, it } from "vitest";
import { createAnalyticsSession } from "./session";
import { getVisitorId } from "./visitor";
import { safeStorage, type SafeStorage } from "./storage";

function memoryStorage(): SafeStorage {
  const map = new Map<string, string>();
  return { get: (key) => map.get(key) ?? null, set: (key, value) => void map.set(key, value) };
}

describe("analytics session", () => {
  it("mints an id and rolls it after the timeout", () => {
    let now = 1_000_000;
    const session = createAnalyticsSession({
      timeoutMinutes: 30,
      storage: memoryStorage(),
      now: () => now,
      generateId: () => `id-${now}`,
    });
    expect(session.getSessionId()).toBe("id-1000000");

    now += 29 * 60_000;
    session.touch();
    now += 20 * 60_000;
    expect(session.getSessionId()).toBe("id-1000000");

    now += 31 * 60_000;
    const next = session.getSessionId();
    expect(next).not.toBe("id-1000000");
  });

  it("reuses a valid stored session and ignores malformed storage", () => {
    const storage = memoryStorage();
    storage.set("tripcord:session", JSON.stringify({ id: "stored", lastActivity: 1_000 }));
    const session = createAnalyticsSession({ storage, now: () => 2_000, generateId: () => "new" });
    expect(session.getSessionId()).toBe("stored");

    const broken = memoryStorage();
    broken.set("tripcord:session", "not json");
    expect(createAnalyticsSession({ storage: broken, generateId: () => "fresh" }).getSessionId()).toBe("fresh");
  });

  it("keeps working when browser storage throws", () => {
    const storage = safeStorage("session");
    expect(() => storage.set("k", "v")).not.toThrow();
    expect(storage.get("k")).toBe("v");
  });
});

describe("visitor identity", () => {
  it("returns a stable persistent id", () => {
    const storage = memoryStorage();
    const first = getVisitorId("persistent", storage);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(getVisitorId("persistent", storage)).toBe(first);
  });

  it("returns null for cookieless and none", () => {
    expect(getVisitorId("cookieless", memoryStorage())).toBeNull();
    expect(getVisitorId("none", memoryStorage())).toBeNull();
  });
});
