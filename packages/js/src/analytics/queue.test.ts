/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnalyticsQueue } from "./queue";
import type { CollectPayload } from "../core/types";

const context = () => ({ language: "pl-PL", timezone: "Europe/Warsaw" });

function setup(over: { batchSize?: number; flushIntervalMs?: number; send?: (p: CollectPayload) => Promise<void> } = {}) {
  const sent: CollectPayload[] = [];
  const send =
    over.send ??
    (async (payload: CollectPayload) => {
      sent.push(payload);
    });
  const queue = createAnalyticsQueue({
    send,
    sessionId: () => "session",
    visitorKey: () => "visitor",
    context,
    batchSize: over.batchSize,
    flushIntervalMs: over.flushIntervalMs,
  });
  return { queue, sent, send };
}

describe("analytics queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("flushes when the batch size is reached", async () => {
    const { queue, sent } = setup({ batchSize: 2 });
    queue.enqueueEvent({ id: "a", name: "a" });
    expect(sent).toHaveLength(0);
    queue.enqueueEvent({ id: "b", name: "b" });
    await vi.runAllTimersAsync();
    expect(sent).toHaveLength(1);
    expect(sent[0].events).toHaveLength(2);
    expect(sent[0]).toMatchObject({ sessionId: "session", visitorKey: "visitor" });
    queue.dispose();
  });

  it("flushes on the interval", async () => {
    const { queue, sent } = setup({ flushIntervalMs: 5000 });
    queue.enqueuePageview({ id: "p", url: "https://x.test/" });
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(1);
    expect(sent[0].pageviews).toEqual([{ id: "p", url: "https://x.test/" }]);
    queue.dispose();
  });

  it("flushes on pagehide", async () => {
    const { queue, sent } = setup();
    queue.enqueuePageview({ id: "p", url: "https://x.test/" });
    window.dispatchEvent(new Event("pagehide"));
    await vi.runAllTimersAsync();
    expect(sent).toHaveLength(1);
    queue.dispose();
  });

  it("drops a failed batch without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { queue } = setup({ send: () => Promise.reject(new Error("network")) });
    queue.enqueueEvent({ id: "a", name: "a" });
    await expect(queue.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(queue.size()).toBe(0);
    queue.dispose();
  });

  it("does not enqueue the same event twice", async () => {
    const { queue, sent } = setup();
    queue.enqueueEvent({ id: "a", name: "a" });
    queue.enqueueEvent({ id: "a", name: "a" });
    await queue.flush();
    expect(sent[0].events).toEqual([{ id: "a", name: "a" }]);
    queue.dispose();
  });

  it("merges a duration update into the pending pageview", async () => {
    const { queue, sent } = setup();
    queue.enqueuePageview({ id: "p", url: "https://x.test/" });
    queue.enqueuePageview({ id: "p", url: "https://x.test/", durationMs: 123 });
    await queue.flush();
    expect(sent[0].pageviews).toEqual([{ id: "p", url: "https://x.test/", durationMs: 123 }]);
    queue.dispose();
  });
});
