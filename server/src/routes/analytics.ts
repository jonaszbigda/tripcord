import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import { requireMembership, requireUser } from "../auth/http";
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
import { isTimeZone, parseRange, type Range } from "../lib/time";
import type { ApiContext } from "./context";
import { httpError } from "./errors";
import { requireProject, type ProjectParams } from "./projects";

const RANGE_ENUM = ["24h", "7d", "30d", "90d"] as const;
const BOTS_ENUM = ["exclude", "include", "only"] as const;

interface AnalyticsQuery {
  range?: Range;
  tz: string;
  compare?: boolean;
  limit: number;
  cursor?: string;
  metric?: "pageviews" | "visitors" | "sessions";
  bots?: "exclude" | "include" | "only";
  includeBots?: boolean;
  path?: string;
  channel?: string;
  source?: string;
  country?: string;
  device?: string;
  browser?: string;
  os?: string;
  event?: string;
  format: "ndjson" | "csv";
  report: "overview" | "pages" | "sources" | "audience" | "events";
}

const filterProperties = {
  range: { type: "string", enum: RANGE_ENUM, default: "7d" },
  tz: { type: "string", default: "UTC", maxLength: 64 },
  bots: { type: "string", enum: BOTS_ENUM },
  includeBots: { type: "boolean" },
  path: { type: "string", maxLength: 2048 },
  channel: { type: "string", maxLength: 40 },
  source: { type: "string", maxLength: 300 },
  country: { type: "string", maxLength: 2 },
  device: { type: "string", maxLength: 40 },
  browser: { type: "string", maxLength: 100 },
  os: { type: "string", maxLength: 100 },
  event: { type: "string", maxLength: 200 },
} as const;

function querySchema(extra: Record<string, unknown>) {
  return { type: "object", properties: { ...filterProperties, ...extra }, additionalProperties: false };
}

function filtersFrom(query: AnalyticsQuery): AnalyticsFilters {
  if (!isTimeZone(query.tz)) {
    throw httpError(400, "Invalid time zone");
  }
  return {
    range: parseRange(query.range),
    timezone: query.tz,
    path: query.path,
    channel: query.channel,
    source: query.source,
    country: query.country,
    device: query.device,
    browser: query.browser,
    os: query.os,
    event: query.event,
    bots: query.bots,
    includeBots: query.includeBots,
  };
}

function pageProject(request: { params: unknown }): ProjectParams {
  return request.params as ProjectParams;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const lines = [columns.join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(row[column])).join(","));
  }
  return lines.join("\n");
}

export function registerAnalyticsRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { db } = ctx;
  const asMember = [requireUser(db, ctx.emailVerification), requireMembership(db, "member")];
  const base = "/api/orgs/:orgId/projects/:projectId/analytics";

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/overview`,
    {
      preValidation: asMember,
      schema: { querystring: querySchema({ compare: { type: "boolean", default: false } }) },
    },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getOverview(db, project, filtersFrom(request.query), request.query.compare ?? false);
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/timeseries`,
    {
      preValidation: asMember,
      schema: {
        querystring: querySchema({
          metric: { type: "string", enum: ["pageviews", "visitors", "sessions"], default: "pageviews" },
        }),
      },
    },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      const filters = filtersFrom(request.query);
      const overview = await getOverview(db, project, filters);
      return { meta: overview.meta, series: overview.series };
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/pages`,
    {
      preValidation: asMember,
      schema: { querystring: querySchema({ limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } }) },
    },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getPages(db, project, filtersFrom(request.query), request.query.limit ?? 20);
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/sources`,
    { preValidation: asMember, schema: { querystring: querySchema({}) } },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getSources(db, project, filtersFrom(request.query));
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/audience`,
    { preValidation: asMember, schema: { querystring: querySchema({}) } },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getAudience(db, project, filtersFrom(request.query));
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/events`,
    {
      preValidation: asMember,
      schema: { querystring: querySchema({ limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } }) },
    },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getEvents(db, project, filtersFrom(request.query), request.query.limit ?? 20);
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/realtime`,
    { preValidation: asMember, schema: { querystring: querySchema({}) } },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      return getRealtime(db, project, filtersFrom(request.query));
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/sessions`,
    {
      preValidation: asMember,
      schema: {
        querystring: querySchema({
          cursor: { type: "string", maxLength: 500 },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
        }),
      },
    },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      const cursor = request.query.cursor === undefined ? undefined : decodeVisitCursor(request.query.cursor);
      if (request.query.cursor !== undefined && cursor === undefined) {
        throw httpError(400, "Invalid cursor");
      }
      return listVisits(db, project, filtersFrom(request.query), {
        cursor,
        limit: request.query.limit ?? 50,
      });
    }
  );

  app.get<{ Params: ProjectParams & { sessionId: string }; Querystring: AnalyticsQuery }>(
    `${base}/sessions/:sessionId`,
    { preValidation: asMember, schema: { querystring: querySchema({}) } },
    async (request) => {
      const project = await requireProject(db, pageProject(request));
      const detail = await getVisit(db, project, request.params.sessionId);
      if (!detail) {
        throw httpError(404, "Not Found");
      }
      return detail;
    }
  );

  app.get<{ Params: ProjectParams; Querystring: AnalyticsQuery }>(
    `${base}/export`,
    {
      preValidation: asMember,
      schema: {
        querystring: querySchema({
          format: { type: "string", enum: ["ndjson", "csv"], default: "ndjson" },
          report: {
            type: "string",
            enum: ["overview", "pages", "sources", "audience", "events"],
            default: "overview",
          },
        }),
      },
    },
    async (request, reply) => {
      const project = await requireProject(db, pageProject(request));
      const filters = filtersFrom(request.query);
      if (request.query.format === "ndjson") {
        reply.header("content-type", "application/x-ndjson; charset=utf-8");
        reply.header("content-disposition", 'attachment; filename="tripcord-analytics.ndjson"');
        const lines = (async function* () {
          for await (const row of exportRows(db, project.id)) {
            yield `${JSON.stringify(row)}\n`;
          }
        })();
        return reply.send(Readable.from(lines));
      }

      const report = request.query.report ?? "overview";
      let rows: Array<Record<string, unknown>> = [];
      let columns: string[] = [];
      if (report === "pages") {
        const data = await getPages(db, project, filters, 100);
        rows = data.pages as unknown as Array<Record<string, unknown>>;
        columns = ["path", "pageviews", "visitors", "entries", "exits", "bounceRate", "avgDurationMs"];
      } else if (report === "sources") {
        const data = await getSources(db, project, filters);
        rows = data.sources as unknown as Array<Record<string, unknown>>;
        columns = ["channel", "source", "referrerHost", "campaign", "visitors", "sessions", "pageviews"];
      } else if (report === "audience") {
        const data = await getAudience(db, project, filters);
        rows = [...data.devices, ...data.browsers, ...data.os, ...data.countries, ...data.languages] as unknown as Array<
          Record<string, unknown>
        >;
        columns = ["name", "visitors", "pageviews"];
      } else if (report === "events") {
        const data = await getEvents(db, project, filters, 100);
        rows = data.events as unknown as Array<Record<string, unknown>>;
        columns = ["name", "count", "uniqueSessions", "lastSeen"];
      } else {
        const overview = await getOverview(db, project, filters);
        rows = [overview.totals as unknown as Record<string, unknown>];
        columns = ["pageviews", "visitors", "sessions", "events", "captures", "bounceRate", "avgDurationMs"];
      }
      reply.header("content-type", "text/csv; charset=utf-8");
      reply.header("content-disposition", 'attachment; filename="tripcord-analytics.csv"');
      return reply.send(toCsv(rows, columns));
    }
  );
}
