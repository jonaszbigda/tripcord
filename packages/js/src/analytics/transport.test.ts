import { describe, expect, it, vi } from "vitest";
import { analyticsEndpoint, createAnalyticsSend } from "./transport";

describe("analytics transport", () => {
  it("derives the collect endpoint from the timeline endpoint", () => {
    expect(analyticsEndpoint("https://ingest.example.com/v1/timeline")).toBe("https://ingest.example.com/v1/collect");
    expect(analyticsEndpoint("https://ingest.example.com/v1/timeline/")).toBe(
      "https://ingest.example.com/v1/collect"
    );
    expect(analyticsEndpoint("https://ingest.example.com/timeline")).toBe("https://ingest.example.com/collect");
    expect(analyticsEndpoint("https://collect.example.com/v1/collect")).toBe("https://collect.example.com/v1/collect");
  });

  it("posts JSON with keepalive and the project key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await createAnalyticsSend("https://ingest.example.com/v1/timeline", "key")(
      { sessionId: "s", events: [{ id: "e", name: "x" }] }
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://ingest.example.com/v1/collect",
      expect.objectContaining({
        method: "POST",
        keepalive: true,
        headers: expect.objectContaining({ "X-Tripcord-Key": "key" }),
      })
    );
    vi.unstubAllGlobals();
  });

  it("rejects a non-2xx response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
    await expect(createAnalyticsSend("https://ingest.example.com/v1/timeline", "key")({ sessionId: "s" })).rejects.toThrow(
      "500"
    );
    vi.unstubAllGlobals();
  });
});
