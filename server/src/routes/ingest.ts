import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { TimelineEvent, TimelineMeta, TimelinePayload } from "@tripcord/js";
import type { Database } from "../db/client";
import type { Project } from "../db/schema";
import { findProjectByApiKey } from "../db/projects";
import { bakeCapture, ensureVisit, stageEvents } from "../db/visits";
import { recordCollect, type CollectEvent, type CollectPageview } from "../db/analytics-writes";
import { countryFromHeaders } from "../analytics/geo";
import { FailureLimiter } from "../failure-limiter";
import { rateLimitErrorBody } from "../rate-limit";
import { MAX_TAGS, tagSchema } from "../tags";

declare module "fastify" {
  interface FastifyRequest {
    project?: Project;
  }
}

const SESSION_ID = { type: "string", minLength: 1, maxLength: 200 } as const;

const timelineEventSchema = {
  type: "object",
  required: ["timestamp", "type", "name"],
  properties: {
    id: { type: "string", maxLength: 200 },
    source: { type: "string", maxLength: 40 },
    timestamp: { type: "number" },
    type: { type: "string", enum: ["custom", "error", "unhandledrejection", "trace"] },
    name: { type: "string" },
    data: { type: "object" },
  },
  additionalProperties: false,
} as const;

const timelineReasonSchema = {
  type: "object",
  required: ["type"],
  properties: {
    type: { type: "string", enum: ["error", "unhandledrejection", "manual"] },
    message: { type: "string" },
    name: { type: "string" },
    data: { type: "object" },
  },
  additionalProperties: false,
} as const;

const timelineMetaSchema = {
  type: "object",
  required: ["url", "userAgent", "capturedAt"],
  properties: {
    url: { type: "string" },
    userAgent: { type: "string" },
    capturedAt: { type: "number" },
  },
  additionalProperties: false,
} as const;

const timelinePayloadSchema = {
  type: "object",
  required: ["sessionId", "reason", "events", "meta"],
  properties: {
    sessionId: SESSION_ID,
    visitorKey: { type: "string", minLength: 8, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" },
    reason: timelineReasonSchema,
    events: { type: "array", items: timelineEventSchema },
    meta: timelineMetaSchema,
    tags: { type: "array", maxItems: MAX_TAGS, uniqueItems: true, items: tagSchema },
  },
  additionalProperties: false,
} as const;

const eventsPayloadSchema = {
  type: "object",
  required: ["sessionId", "events"],
  properties: {
    sessionId: SESSION_ID,
    events: { type: "array", minItems: 1, maxItems: 1000, items: timelineEventSchema },
  },
  additionalProperties: false,
} as const;

const sessionMintSchema = { type: "object", additionalProperties: false } as const;

const CLIENT_ID = { type: "string", minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" } as const;

const collectPageviewSchema = {
  type: "object",
  required: ["id", "url"],
  properties: {
    id: CLIENT_ID,
    url: { type: "string", minLength: 1, maxLength: 2048 },
    title: { type: "string", maxLength: 300 },
    referrer: { type: "string", maxLength: 2048 },
    occurredAt: { type: "number" },
    durationMs: { type: "number", minimum: 0 },
    meta: { type: "object" },
  },
  additionalProperties: false,
} as const;

const collectEventSchema = {
  type: "object",
  required: ["id", "name"],
  properties: {
    id: CLIENT_ID,
    name: { type: "string", minLength: 1, maxLength: 200 },
    data: { type: "object" },
    occurredAt: { type: "number" },
    type: { type: "string", enum: ["custom", "trace"] },
    tags: { type: "array", maxItems: 10, uniqueItems: true, items: { type: "string", maxLength: 64 } },
  },
  additionalProperties: false,
} as const;

const collectPayloadSchema = {
  type: "object",
  required: ["sessionId"],
  anyOf: [{ required: ["pageviews"] }, { required: ["events"] }],
  properties: {
    sessionId: { type: "string", minLength: 1, maxLength: 200 },
    visitorKey: { type: "string", minLength: 8, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" },
    pageviews: { type: "array", minItems: 1, maxItems: 100, items: collectPageviewSchema },
    events: { type: "array", minItems: 1, maxItems: 100, items: collectEventSchema },
    context: {
      type: "object",
      properties: {
        screen: { type: "string", maxLength: 100 },
        language: { type: "string", maxLength: 100 },
        timezone: { type: "string", maxLength: 100 },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
} as const;

interface CollectBody {
  sessionId: string;
  visitorKey?: string;
  pageviews?: CollectPageview[];
  events?: CollectEvent[];
  context?: { screen?: string; language?: string; timezone?: string };
}

/** "https://Example.com:443/path" → "https://example.com". */
function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export interface IngestRouteOptions {
  rateLimitMax: number;
  rateLimitWindow: string;
  /** Requests with an unknown or revoked key allowed per IP per minute. */
  invalidKeyLimitMax: number;
  /** Collect is higher-volume than capture, so it gets its own project limit. */
  analyticsRateLimitMax?: number;
  analyticsRateLimitWindow?: string;
  /** Enables cookieless visitor keys; never logged or stored. */
  visitorHashSecret?: string;
  /** Trusted proxy header for the country; empty disables geo. */
  geoCountryHeader?: string;
}

/** The key from either supported header, or undefined. */
export function readApiKey(headers: Record<string, string | string[] | undefined>): string | undefined {
  const header = headers["x-tripcord-key"];
  if (typeof header === "string" && header.length > 0) {
    return header;
  }
  const authorization = headers["authorization"];
  if (typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice("bearer ".length).trim();
    return token.length > 0 ? token : undefined;
  }
  return undefined;
}

/** Stamps a missing source; the endpoint knows which side it is usually talking to. */
function withSource(events: TimelineEvent[], fallback: string): TimelineEvent[] {
  return events.map((event) => (event.source ? event : { ...event, source: fallback }));
}

export function registerIngestRoutes(app: FastifyInstance, db: Database, options: IngestRouteOptions): void {
  // One limiter for every ingest route: a bad key is a bad key whichever
  // endpoint it hits. It runs before the lookup, so a flood of bad keys doesn't
  // reach the database.
  const invalidKeys = new FailureLimiter(options.invalidKeyLimitMax, 60_000);

  const preValidation = async (request: FastifyRequest, reply: FastifyReply) => {
    const apiKey = readApiKey(request.headers);
    if (apiKey === undefined) {
      return reply.code(401).send({ error: "Missing API key" });
    }
    const retryInMs = invalidKeys.blockedFor(request.ip);
    if (retryInMs > 0) {
      const seconds = Math.ceil(retryInMs / 1000);
      return reply
        .code(429)
        .header("retry-after", String(seconds))
        .send({ error: `Too many invalid API key attempts, retry in ${seconds} seconds` });
    }
    const project = await findProjectByApiKey(db, apiKey);
    if (!project) {
      invalidKeys.recordFailure(request.ip);
      return reply.code(401).send({ error: "Invalid API key" });
    }
    request.project = project;
  };

  const rateLimit = {
    max: options.rateLimitMax,
    timeWindow: options.rateLimitWindow,
    hook: "preHandler" as const,
    keyGenerator: (request: FastifyRequest) => (request.project as Project).id,
    errorResponseBuilder: rateLimitErrorBody,
  };

  const analyticsRateLimit = {
    ...rateLimit,
    max: options.analyticsRateLimitMax ?? 600,
    timeWindow: options.analyticsRateLimitWindow ?? "1 minute",
  };

  // Registered under the /v1 prefix in app.ts.
  app.post<{ Body: TimelinePayload }>(
    "/timeline",
    { schema: { body: timelinePayloadSchema }, preValidation, config: { rateLimit } },
    async (request, reply) => {
      const project = request.project as Project;
      const meta = request.body.meta as TimelineMeta;
      const capture = await bakeCapture(db, project, {
        sessionId: request.body.sessionId,
        reason: request.body.reason,
        events: withSource(request.body.events, "browser"),
        meta,
        tags: request.body.tags ?? [],
        visitorKey: request.body.visitorKey,
        country: countryFromHeaders(request.headers, options.geoCountryHeader ?? "cf-ipcountry"),
        // Clamp a clock-skewed future timestamp, but keep a backdated one: a
        // capture can describe a moment from days ago.
        occurredAt: new Date(Math.min(Date.now(), meta.capturedAt)),
      });
      return reply.code(201).send({ id: capture.id, sessionId: request.body.sessionId, eventCount: capture.eventCount });
    }
  );

  app.post<{ Body: CollectBody }>(
    "/collect",
    { schema: { body: collectPayloadSchema }, preValidation, config: { rateLimit: analyticsRateLimit } },
    async (request, reply) => {
      const project = request.project as Project;
      if (!project.analyticsEnabled) {
        return reply.code(403).send({ error: "Analytics is disabled for this project" });
      }
      const origin = request.headers.origin;
      if (project.allowedOrigins.length > 0 && origin !== undefined) {
        const normalized = normalizeOrigin(origin);
        if (normalized === null || !project.allowedOrigins.includes(normalized)) {
          return reply.code(403).send({ error: "Origin is not allowed for this project" });
        }
      }
      const country = countryFromHeaders(request.headers, options.geoCountryHeader ?? "cf-ipcountry");
      const result = await recordCollect(db, {
        project,
        sessionId: request.body.sessionId,
        visitorKey: request.body.visitorKey,
        pageviews: request.body.pageviews,
        events: request.body.events,
        context: request.body.context,
        ip: request.ip,
        userAgent: request.headers["user-agent"],
        visitorHashSecret: options.visitorHashSecret,
        country,
      });
      return reply.code(202).send({
        sessionId: result.sessionId,
        visitId: result.visitId,
        accepted: { pageviews: result.pageviews, events: result.events },
      });
    }
  );

  app.post<{ Body: { sessionId: string; events: TimelineEvent[] } }>(
    "/events",
    { schema: { body: eventsPayloadSchema }, preValidation, config: { rateLimit } },
    async (request, reply) => {
      const project = request.project as Project;
      const staged = await stageEvents(db, project.id, request.body.sessionId, withSource(request.body.events, "server"));
      return reply.code(202).send({ sessionId: request.body.sessionId, staged });
    }
  );

  app.post(
    "/sessions",
    { schema: { body: sessionMintSchema }, preValidation, config: { rateLimit } },
    async (request, reply) => {
      const project = request.project as Project;
      const sessionId = randomUUID();
      await ensureVisit(db, project.id, sessionId);
      return reply.code(201).send({ sessionId });
    }
  );
}
