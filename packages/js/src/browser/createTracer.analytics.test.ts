/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTracer } from "./createTracer";

function callsByUrl(fetchMock: ReturnType<typeof vi.fn>) {
  const collect = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith("/v1/collect"));
  const timeline = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith("/v1/timeline"));
  return {
    collect: collect.map((call) => JSON.parse(call[1].body)),
    timeline: timeline.map((call) => JSON.parse(call[1].body)),
  };
}

describe("browser createTracer analytics mode", () => {
  let tracers: Array<ReturnType<typeof createTracer>> = [];

  function tracked(config: Parameters<typeof createTracer>[0]) {
    const tracer = createTracer(config);
    tracers.push(tracer);
    return tracer;
  }

  beforeEach(() => {
    sessionStorage.clear();
    try {
      localStorage.clear();
    } catch {
      // jsdom may not provide localStorage in every configuration
    }
    tracers = [];
    history.replaceState(null, "", "/start");
  });

  afterEach(() => {
    tracers.forEach((tracer) => tracer.dispose());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    try {
      delete (navigator as Navigator & { doNotTrack?: string }).doNotTrack;
    } catch {
      // ignore
    }
  });

  const base = {
    endpoint: "https://ingest.example.com/v1/timeline",
    apiKey: "key",
    captureErrors: false,
    analytics: true,
  } as const;

  it("sends a pageview only when flushed, and defaults analytics on", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);

    const tracer = tracked({ ...base, analytics: { autoPageviews: true, flushIntervalMs: 60_000 } });
    expect(fetchMock).not.toHaveBeenCalled();

    await tracer.flush();
    const { collect } = callsByUrl(fetchMock);
    expect(collect).toHaveLength(1);
    expect(collect[0]).toMatchObject({
      sessionId: expect.any(String),
      pageviews: [expect.objectContaining({ url: `${location.origin}/start` })],
    });
    expect(tracer.getSessionId()).toBe(collect[0].sessionId);
  });

  it("sends track() to collect and keeps the same event in the reprostep buffer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);

    const tracer = tracked({ ...base, analytics: { autoPageviews: false } });
    tracer.track("cta_click", { label: "hero" });
    tracer.capture("signup");
    await tracer.flush();

    const { collect, timeline } = callsByUrl(fetchMock);
    expect(collect[0].events).toEqual([expect.objectContaining({ name: "cta_click" })]);
    expect(timeline[0].events).toEqual([expect.objectContaining({ name: "cta_click" })]);
    expect(collect[0].events[0].id).toBe(timeline[0].events[0].id);
  });

  it("works analytics-only without touching the reprostep buffer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);

    const tracer = tracked({
      ...base,
      reprosteps: false,
      analytics: { autoPageviews: false },
    });
    tracer.track("cta_click");
    tracer.capture("nothing-to-send");
    await tracer.flush();

    const { collect, timeline } = callsByUrl(fetchMock);
    expect(collect[0].events).toEqual([expect.objectContaining({ name: "cta_click" })]);
    expect(timeline).toEqual([]);
    expect(sessionStorage.getItem("__tripcord_buffer")).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reprosteps disabled"));
  });

  it("respects Do Not Track for analytics but keeps error capture", async () => {
    Object.defineProperty(navigator, "doNotTrack", { configurable: true, get: () => "1" });
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);

    const tracer = tracked({ ...base, captureErrors: true, analytics: { autoPageviews: false } });
    tracer.track("cta_click");
    window.dispatchEvent(new ErrorEvent("error", { message: "boom" }));
    await tracer.flush();

    const { collect, timeline } = callsByUrl(fetchMock);
    expect(collect).toEqual([]);
    expect(timeline).toHaveLength(1);
  });

  it("keeps the analytics session across instances", () => {
    const first = tracked({ ...base, analytics: { autoPageviews: false } });
    const id = first.getSessionId();
    first.dispose();
    const second = tracked({ ...base, analytics: { autoPageviews: false } });
    expect(second.getSessionId()).toBe(id);
  });

  it("does not create analytics state when analytics is off", () => {
    const tracer = tracked({ endpoint: "https://ingest.example.com/v1/timeline", apiKey: "key" });
    expect(tracer.getSessionId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(sessionStorage.getItem("tripcord:session")).toBeNull();
  });
});
