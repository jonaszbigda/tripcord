import type { FastifyInstance } from "fastify";
import { requireMembership, requireUser } from "../auth/http";
import type { Database } from "../db/client";
import type { Project } from "../db/schema";
import { deleteProject } from "../deletion";
import {
  createApiKey,
  createProject,
  findApiKeyInOrg,
  findProjectInOrg,
  listApiKeys,
  listProjects,
  revokeApiKey,
  updateProjectSettings,
  type ProjectSettings,
} from "../db/projects";
import { isUuid } from "../uuid";
import { isTimeZone } from "../lib/time";
import type { ApiContext } from "./context";
import { httpError, requireName } from "./errors";
import { nameBodySchema } from "./orgs";

type OrgParams = { orgId: string };
export type ProjectParams = OrgParams & { projectId: string };
type KeyParams = ProjectParams & { keyId: string };

/** 404 unless the project exists in the org. Every project-scoped route calls it first. */
export async function requireProject(db: Database, { orgId, projectId }: ProjectParams): Promise<Project> {
  const project = isUuid(projectId) ? await findProjectInOrg(db, orgId, projectId) : undefined;
  if (!project) {
    throw httpError(404, "Not Found");
  }
  return project;
}

// Key logic lives in db/projects.ts (shared with the CLI). These routes only add
// the tenant check: every project and key is looked up through :orgId first.
export function registerProjectRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { db } = ctx;
  const asMember = [requireUser(db, ctx.emailVerification), requireMembership(db, "member")];
  const asOwner = [requireUser(db, ctx.emailVerification), requireMembership(db, "owner")];

  app.get<{ Params: OrgParams }>("/api/orgs/:orgId/projects", { preValidation: asMember }, async (request) => ({
    projects: await listProjects(db, { orgId: request.params.orgId }),
  }));

  app.get<{ Params: ProjectParams }>(
    "/api/orgs/:orgId/projects/:projectId",
    { preValidation: asMember },
    async (request) => ({ project: await requireProject(db, request.params) })
  );

  app.patch<{ Params: ProjectParams; Body: ProjectSettings }>(
    "/api/orgs/:orgId/projects/:projectId",
    {
      preValidation: asOwner,
      schema: {
        body: {
          type: "object",
          properties: {
            name: { type: "string", minLength: 1, maxLength: 100 },
            timezone: { type: "string", maxLength: 64 },
            retentionDays: { type: "integer", minimum: 1, maximum: 730 },
            analyticsEnabled: { type: "boolean" },
            reprostepsEnabled: { type: "boolean" },
            identityMode: { type: "string", enum: ["cookieless", "persistent"] },
            allowedOrigins: {
              type: "array",
              maxItems: 20,
              uniqueItems: true,
              items: { type: "string", maxLength: 300 },
            },
          },
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      const project = await requireProject(db, request.params);
      const body = request.body;
      if (body.name !== undefined) {
        body.name = requireName(body.name, "Project name");
      }
      if (body.timezone !== undefined && !isTimeZone(body.timezone)) {
        throw httpError(400, "Invalid time zone");
      }
      if (body.allowedOrigins !== undefined) {
        body.allowedOrigins = body.allowedOrigins.map((value) => {
          try {
            const url = new URL(value);
            if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad protocol");
            return url.origin;
          } catch {
            throw httpError(400, "allowedOrigins must be absolute http(s) URLs");
          }
        });
      }
      const updated = await updateProjectSettings(db, project.id, body);
      return { project: updated };
    }
  );

  app.post<{ Params: OrgParams; Body: { name: string } }>(
    "/api/orgs/:orgId/projects",
    { preValidation: asMember, schema: { body: nameBodySchema } },
    async (request, reply) => {
      const name = requireName(request.body.name, "Project name");
      return reply.code(201).send(await createProject(db, request.params.orgId, name));
    }
  );

  app.delete<{ Params: ProjectParams }>(
    "/api/orgs/:orgId/projects/:projectId",
    { preValidation: asOwner },
    async (request, reply) => {
      const project = await requireProject(db, request.params);
      await deleteProject(db, project.id);
      return reply.code(204).send();
    }
  );

  app.get<{ Params: ProjectParams }>(
    "/api/orgs/:orgId/projects/:projectId/keys",
    { preValidation: asMember },
    async (request) => {
      await requireProject(db, request.params);
      return { keys: await listApiKeys(db, request.params.projectId) };
    }
  );

  app.post<{ Params: ProjectParams }>(
    "/api/orgs/:orgId/projects/:projectId/keys",
    { preValidation: asMember },
    async (request, reply) => {
      await requireProject(db, request.params);
      const created = await createApiKey(db, request.params.projectId);
      if (!created) {
        throw httpError(404, "Not Found");
      }
      return reply.code(201).send(created);
    }
  );

  app.post<{ Params: KeyParams }>(
    "/api/orgs/:orgId/projects/:projectId/keys/:keyId/revoke",
    { preValidation: asMember },
    async (request) => {
      const { orgId, projectId, keyId } = request.params;
      const found = isUuid(projectId) && isUuid(keyId) ? await findApiKeyInOrg(db, orgId, projectId, keyId) : undefined;
      const result = found ? await revokeApiKey(db, keyId) : undefined;
      if (!result) {
        throw httpError(404, "Not Found");
      }
      return result;
    }
  );
}
