import type { CollectPayload } from "../core/types";

/** `/v1/timeline` → `/v1/collect`; other endpoints are used as given. */
export function analyticsEndpoint(endpoint: string): string {
  return endpoint.replace(/\/timeline\/?$/, "/collect");
}

export function createAnalyticsSend(endpoint: string, apiKey: string) {
  const target = analyticsEndpoint(endpoint);
  return async (payload: CollectPayload): Promise<void> => {
    const response = await fetch(target, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-Tripcord-Key": apiKey,
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`analytics request failed with ${response.status}`);
    }
  };
}
