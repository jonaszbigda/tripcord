import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Project } from "../db/schema";
import { hasControlChars } from "../names";
import {
  createApiKey,
  createProject,
  findApiKeyInOrg,
  findProjectByExternalId,
  findProjectInOrg,
  listApiKeys,
  listProjectsPage,
  decodeProjectCursor,
  revokeApiKey,
  updateProjectSettings,
  type ProjectSettings,
} from "../db/projects";
import { deleteProject } from "../deletion";
import { isUuid } from "../uuid";
import { requireServiceToken } from "../service/http";
import { rateLimitErrorBody } from "../rate-limit";
import { isTimeZone, parseRange, type Range } from "../lib/time";
import type { ApiContext } from "./context";
import { httpError } from "./errors";
import {
  decodeCursor,
  getSession,
  listSessions,
  listTags,
  summarizeTimelines,
  type ReasonType,
  type TimelineFilters,
} from "../db/session-reads";
import {
  decodeVisitCursor,
  getAudience,
  getEvents,
  getOverview,
  getPages,
  getRealtime,
  getSources,
  getVisit,
  listVisits,
  type AnalyticsFilters,
} from "../db/analytics-reads";
import { exportRows } from "../db/analytics-export";
import { deleteSessionFacts, deleteVisitorFacts } from "../db/erasure";
import { Readable } from "node:stream";

export interface ServiceRouteOptions {
  serviceRateLimitMax?: number;
  serviceRateLimitWindow?: string;
}

interface ServiceParams {
  projectId: string;
}

interface ProjectBody {
  name?: string;
  externalId?: string;
  timezone?: string;
  retentionDays?: number;
  analyticsEnabled?: boolean;
  reprostepsEnabled?: boolean;
  identityMode?: "cookieless" | "persistent";
  allowedOrigins?: string[];
}

const analyticsFilterProperties = {
  range: { type: "string", enum: ["24h", "7d", "30d", "90d"], default: "7d" },
  tz: { type: "string", default: "UTC", maxLength: 64 },
  bots: { type: "string", enum: ["exclude", "include", "only"] },
  path: { type: "string", maxLength: 2048 },
  channel: { type: "string", maxLength: 40 },
  source: { type: "string", maxLength: 300 },
  country: { type: "string", maxLength: 2 },
  device: { type: "string", maxLength: 40 },
  browser: { type: "string", maxLength: 100 },
  os: { type: "string", maxLength: 100 },
  event: { type: "string", maxLength: 200 },
} as const;

const projectProperties = {
  name: { type: "string", minLength: 1, maxLength: 100 },
  externalId: { type: "string", minLength: 1, maxLength: 200 },
  timezone: { type: "string", maxLength: 64 },
  retentionDays: { type: "integer", minimum: 1, maximum: 730 },
  analyticsEnabled: { type: "boolean" },
  reprostepsEnabled: { type: "boolean" },
  identityMode: { type: "string", enum: ["cookieless", "persistent"] },
  allowedOrigins: { type: "array", maxItems: 20, uniqueItems: true, items: { type: "string", maxLength: 300 } },
} as const;

function schema(properties: Record<string, unknown>, required: string[] = []) {
  return { type: "object", properties, required, additionalProperties: false };
}

function normalizeOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function settingsFrom(body: ProjectBody): ProjectSettings {
  const settings: ProjectSettings = {};
  if (body.externalId !== undefined) settings.externalId = body.externalId.trim();
  if (body.timezone !== undefined) {
    if (!isTimeZone(body.timezone)) throw httpError(400, "Invalid time zone");
    settings.timezone = body.timezone;
  }
  if (body.retentionDays !== undefined) settings.retentionDays = body.retentionDays;
  if (body.analyticsEnabled !== undefined) settings.analyticsEnabled = body.analyticsEnabled;
  if (body.reprostepsEnabled !== undefined) settings.reprostepsEnabled = body.reprostepsEnabled;
  if (body.identityMode !== undefined) settings.identityMode = body.identityMode;
  if (body.allowedOrigins !== undefined) {
    const origins = body.allowedOrigins.map(normalizeOrigin);
    if (origins.some((origin) => origin === undefined)) {
      throw httpError(400, "allowedOrigins must be absolute http(s) URLs");
    }
    settings.allowedOrigins = origins as string[];
  }
  return settings;
}

function requireProjectName(body: ProjectBody): string {
  const name = body.name?.trim();
  if (!name) throw httpError(400, "Project name is required");
  if (hasControlChars(name)) throw httpError(400, "Project name must not contain control characters");
  return name;
}

function analyticsFilters(query: {
  range?: Range;
  tz: string;
  bots?: "exclude" | "include" | "only";
  path?: string;
  channel?: string;
  source?: string;
  country?: string;
  device?: string;
  browser?: string;
  os?: string;
  event?: string;
}): AnalyticsFilters {
  if (!isTimeZone(query.tz)) throw httpError(400, "Invalid time zone");
  return {
    range: parseRange(query.range),
    timezone: query.tz,
    bots: query.bots,
    path: query.path,
    channel: query.channel,
    source: query.source,
    country: query.country,
    device: query.device,
    browser: query.browser,
    os: query.os,
    event: query.event,
  };
}

const timelineFilterProperties = {
  range: { type: "string", enum: ["24h", "7d", "30d"], default: "7d" },
  reasonType: { type: "array", maxItems: 3, items: { type: "string", enum: ["error", "unhandledrejection", "manual"] } },
  tag: { type: "array", maxItems: 10, items: { type: "string", maxLength: 50 } },
  reason: { type: "string", pattern: "^[0-9a-f]{32}$" },
  tz: { type: "string", default: "UTC", maxLength: 64 },
} as const;

function timelineFilters(query: {
  range: "24h" | "7d" | "30d";
  reasonType?: ReasonType[];
  tag?: string[];
  reason?: string;
}): TimelineFilters {
  return { range: query.range, reasonTypes: query.reasonType ?? [], tags: query.tag ?? [], reason: query.reason };
}

export function registerServiceRoutes(
  app: FastifyInstance,
  ctx: ApiContext,
  options: ServiceRouteOptions = {}
): void {
  const { db } = ctx;
  const rateLimit = {
    max: options.serviceRateLimitMax ?? 600,
    timeWindow: options.serviceRateLimitWindow ?? "1 minute",
    hook: "preHandler" as const,
    keyGenerator: (request: FastifyRequest) => request.service?.tokenId ?? request.ip,
    errorResponseBuilder: rateLimitErrorBody,
  };
  const guard = (scope?: Parameters<typeof requireServiceToken>[1]) => [
    requireServiceToken(db, scope),
  ];
  const orgId = (request: FastifyRequest): string => {
    if (!request.service) throw httpError(401, "Missing service token");
    return request.service.orgId;
  };
  async function projectOr404(request: FastifyRequest): Promise<Project> {
    const projectId = (request.params as ServiceParams).projectId;
    const project = isUuid(projectId) ? await findProjectInOrg(db, orgId(request), projectId) : undefined;
    if (!project) throw httpError(404, "Not Found");
    return project;
  }

  // --- token + projects ----------------------------------------------------

  app.get("/api/service/me", { preValidation: guard(), config: { rateLimit } }, async (request) => ({
    service: request.service,
  }));

  app.get<{ Querystring: { limit: number; cursor?: string } }>(
    "/api/service/projects",
    {
      preValidation: guard("projects:read"),
      config: { rateLimit },
      schema: {
        querystring: schema({
          limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          cursor: { type: "string", maxLength: 500 },
        }),
      },
    },
    async (request) => {
      const cursor = request.query.cursor === undefined ? undefined : decodeProjectCursor(request.query.cursor);
      if (request.query.cursor !== undefined && !cursor) throw httpError(400, "Invalid cursor");
      return listProjectsPage(db, orgId(request), { limit: request.query.limit ?? 50, cursor });
    }
  );

  app.post<{ Body: ProjectBody }>(
    "/api/service/projects",
    {
      preValidation: guard("projects:write"),
      config: { rateLimit },
      schema: { body: schema(projectProperties, ["name"]) },
    },
    async (request, reply) => {
      const name = requireProjectName(request.body);
      const settings = settingsFrom(request.body);
      const organizationId = orgId(request);
      if (typeof settings.externalId === "string") {
        const existing = await findProjectByExternalId(db, organizationId, settings.externalId);
        if (existing) throw httpError(409, "A project with this externalId already exists");
      }
      const created = await createProject(db, organizationId, name, { ...settings, createKey: false });
      return reply.code(201).send({ project: created.project });
    }
  );

  app.put<{ Params: { externalId: string }; Body: ProjectBody }>(
    "/api/service/projects/:externalId",
    {
      preValidation: guard("projects:write"),
      config: { rateLimit },
      schema: { body: schema(projectProperties) },
    },
    async (request, reply) => {
      const externalId = request.params.externalId;
      if (externalId.length === 0 || externalId.length > 200) throw httpError(400, "Invalid externalId");
      const existing = await findProjectByExternalId(db, orgId(request), externalId);
      const settings = {
        ...settingsFrom(request.body),
        externalId,
        ...(request.body.name === undefined ? {} : { name: requireProjectName(request.body) }),
      };
      if (existing) {
        const updated = await updateProjectSettings(db, existing.id, settings);
        return reply.code(200).send({ project: updated });
      }
      const name = requireProjectName(request.body);
      const created = await createProject(db, orgId(request), name, { ...settings, createKey: false });
      return reply.code(201).send({ project: created.project });
    }
  );

  app.get<{ Params: ServiceParams }>(
    "/api/service/projects/:projectId",
    { preValidation: guard("projects:read"), config: { rateLimit } },
    async (request) => ({ project: await projectOr404(request) })
  );

  app.patch<{ Params: ServiceParams; Body: ProjectBody }>(
    "/api/service/projects/:projectId",
    {
      preValidation: guard("projects:write"),
      config: { rateLimit },
      schema: { body: schema(projectProperties) },
    },
    async (request) => {
      const project = await projectOr404(request);
      const updated = await updateProjectSettings(db, project.id, settingsFrom(request.body));
      return { project: updated };
    }
  );

  app.delete<{ Params: ServiceParams }>(
    "/api/service/projects/:projectId",
    { preValidation: guard("projects:write"), config: { rateLimit } },
    async (request, reply) => {
      const project = await projectOr404(request);
      await deleteProject(db, project.id);
      return reply.code(204).send();
    }
  );

  // --- keys ----------------------------------------------------------------

  app.get<{ Params: ServiceParams }>(
    "/api/service/projects/:projectId/keys",
    { preValidation: guard("keys:write"), config: { rateLimit } },
    async (request) => {
      const project = await projectOr404(request);
      return { keys: await listApiKeys(db, project.id) };
    }
  );

  app.post<{ Params: ServiceParams; Body: { name?: string } }>(
    "/api/service/projects/:projectId/keys",
    {
      preValidation: guard("keys:write"),
      config: { rateLimit },
      schema: {
        body: schema({ name: { type: "string", minLength: 1, maxLength: 100 } }),
      },
    },
    async (request, reply) => {
      const project = await projectOr404(request);
      const created = await createApiKey(db, project.id, request.body.name);
      if (!created) throw httpError(404, "Not Found");
      return reply.code(201).send(created);
    }
  );

  app.post<{ Params: ServiceParams & { keyId: string } }>(
    "/api/service/projects/:projectId/keys/:keyId/revoke",
    { preValidation: guard("keys:write"), config: { rateLimit } },
    async (request) => {
      const project = await projectOr404(request);
      const keyId = request.params.keyId;
      const found = isUuid(keyId) ? await findApiKeyInOrg(db, orgId(request), project.id, keyId) : undefined;
      const result = found ? await revokeApiKey(db, keyId) : undefined;
      if (!result) throw httpError(404, "Not Found");
      return result;
    }
  );

  // --- analytics -----------------------------------------------------------

  const analyticsBase = "/api/service/projects/:projectId";
  const withAnalytics = (suffix: string) => `${analyticsBase}${suffix}`;

  app.get<{ Params: ServiceParams; Querystring: Record<string, unknown> & { tz: string } }>(
    withAnalytics("/analytics/overview"),
    {
      preValidation: guard("analytics:read"),
      config: { rateLimit },
      schema: {
        querystring: schema({ ...analyticsFilterProperties, compare: { type: "boolean", default: false } }),
      },
    },
    async (request) => {
      const project = await projectOr404(request);
      const query = request.query as unknown as { compare?: boolean } & Parameters<typeof analyticsFilters>[0];
      return getOverview(db, project, analyticsFilters(query), query.compare ?? false);
    }
  );

  for (const report of ["timeseries", "pages", "sources", "audience", "events", "realtime"] as const) {
    app.get<{ Params: ServiceParams; Querystring: Record<string, unknown> & { tz: string } }>(
      withAnalytics(`/analytics/${report}`),
      {
        preValidation: guard("analytics:read"),
        config: { rateLimit },
        schema: {
          querystring: schema({
            ...analyticsFilterProperties,
            ...(report === "pages" || report === "events"
              ? { limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } }
              : {}),
          }),
        },
      },
      async (request) => {
        const project = await projectOr404(request);
        const filters = analyticsFilters(request.query as unknown as Parameters<typeof analyticsFilters>[0]);
        const limit = (request.query as { limit?: number }).limit ?? 20;
        if (report === "pages") return getPages(db, project, filters, limit);
        if (report === "sources") return getSources(db, project, filters);
        if (report === "audience") return getAudience(db, project, filters);
        if (report === "events") return getEvents(db, project, filters, limit);
        if (report === "realtime") return getRealtime(db, project, filters);
        const overview = await getOverview(db, project, filters);
        return { meta: overview.meta, series: overview.series };
      }
    );
  }

  app.get<{ Params: ServiceParams; Querystring: Record<string, unknown> & { tz: string } }>(
    withAnalytics("/sessions"),
    {
      preValidation: guard("analytics:read"),
      config: { rateLimit },
      schema: {
        querystring: schema({
          ...analyticsFilterProperties,
          cursor: { type: "string", maxLength: 500 },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
        }),
      },
    },
    async (request) => {
      const project = await projectOr404(request);
      const query = request.query as unknown as Parameters<typeof analyticsFilters>[0] & {
        cursor?: string;
        limit?: number;
      };
      const cursor = query.cursor === undefined ? undefined : decodeVisitCursor(query.cursor);
      if (query.cursor !== undefined && !cursor) throw httpError(400, "Invalid cursor");
      return listVisits(db, project, analyticsFilters(query), { cursor, limit: query.limit ?? 50 });
    }
  );

  app.get<{ Params: ServiceParams & { sessionId: string }; Querystring: { tz: string } }>(
    withAnalytics("/sessions/:sessionId"),
    { preValidation: guard("analytics:read"), config: { rateLimit }, schema: { querystring: schema({}) } },
    async (request) => {
      const project = await projectOr404(request);
      const detail = await getVisit(db, project, request.params.sessionId);
      if (!detail) throw httpError(404, "Not Found");
      return detail;
    }
  );

  // --- reprosteps ---------------------------------------------------------

  app.get<{ Params: ServiceParams; Querystring: Record<string, unknown> & { tz: string } }>(
    withAnalytics("/timelines"),
    {
      preValidation: guard("reprosteps:read"),
      config: { rateLimit },
      schema: {
        querystring: schema({
          ...timelineFilterProperties,
          cursor: { type: "string", maxLength: 200 },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
        }),
      },
    },
    async (request) => {
      const project = await projectOr404(request);
      const query = request.query as unknown as Parameters<typeof timelineFilters>[0] & {
        cursor?: string;
        limit?: number;
      };
      return listSessions(db, project.id, timelineFilters(query), {
        cursor: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
        limit: query.limit ?? 50,
      });
    }
  );

  app.get<{ Params: ServiceParams; Querystring: Record<string, unknown> & { tz: string } }>(
    withAnalytics("/timelines/summary"),
    {
      preValidation: guard("reprosteps:read"),
      config: { rateLimit },
      schema: { querystring: schema(timelineFilterProperties) },
    },
    async (request) => {
      const project = await projectOr404(request);
      const query = request.query as unknown as Parameters<typeof timelineFilters>[0] & { tz: string };
      if (!isTimeZone(query.tz)) throw httpError(400, "Invalid time zone");
      return summarizeTimelines(db, project.id, timelineFilters(query), query.tz);
    }
  );

  app.get<{ Params: ServiceParams; Querystring: { range: "24h" | "7d" | "30d" } }>(
    withAnalytics("/timelines/tags"),
    {
      preValidation: guard("reprosteps:read"),
      config: { rateLimit },
      schema: {
        querystring: schema({ range: { type: "string", enum: ["24h", "7d", "30d"], default: "7d" } }),
      },
    },
    async (request) => {
      const project = await projectOr404(request);
      return { tags: await listTags(db, project.id, request.query.range) };
    }
  );

  app.get<{ Params: ServiceParams & { sessionId: string } }>(
    withAnalytics("/timelines/:sessionId"),
    { preValidation: guard("reprosteps:read"), config: { rateLimit } },
    async (request) => {
      const project = await projectOr404(request);
      const detail = await getSession(db, project.id, request.params.sessionId);
      if (!detail) throw httpError(404, "Not Found");
      return detail;
    }
  );

  // --- export and erasure --------------------------------------------------

  app.get<{ Params: ServiceParams; Querystring: { format: "ndjson" } }>(
    withAnalytics("/export"),
    {
      preValidation: guard("export:read"),
      config: { rateLimit },
      schema: { querystring: schema({ format: { type: "string", enum: ["ndjson"], default: "ndjson" } }) },
    },
    async (request, reply) => {
      const project = await projectOr404(request);
      reply.header("content-type", "application/x-ndjson; charset=utf-8");
      reply.header("content-disposition", 'attachment; filename="tripcord-analytics.ndjson"');
      const lines = (async function* () {
        for await (const row of exportRows(db, project.id)) {
          yield `${JSON.stringify(row)}\n`;
        }
      })();
      return reply.send(Readable.from(lines));
    }
  );

  app.delete<{ Params: ServiceParams & { sessionId: string } }>(
    withAnalytics("/sessions/:sessionId"),
    { preValidation: guard("data:delete"), config: { rateLimit } },
    async (request, reply) => {
      const project = await projectOr404(request);
      await deleteSessionFacts(db, project.id, request.params.sessionId);
      return reply.code(204).send();
    }
  );

  app.delete<{ Params: ServiceParams & { visitorKey: string } }>(
    withAnalytics("/visitors/:visitorKey"),
    { preValidation: guard("data:delete"), config: { rateLimit } },
    async (request, reply) => {
      const project = await projectOr404(request);
      await deleteVisitorFacts(db, project.id, request.params.visitorKey);
      return reply.code(204).send();
    }
  );
}
