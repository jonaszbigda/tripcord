import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Database } from "./client";
import { apiKeys, projects, type ApiKey, type Project } from "./schema";
import { generateApiKey, hashApiKey } from "../keys";

export interface CreatedProject {
  project: Project;
  /** Plaintext key — returned once, never stored. */
  key: string;
}

/** A key as it may be shown to users — everything except the hash. */
export type ApiKeySummary = Pick<ApiKey, "id" | "projectId" | "prefix" | "name" | "createdAt" | "revokedAt">;

export interface CreatedApiKey {
  apiKey: ApiKeySummary;
  /** Plaintext key — returned once, never stored. */
  key: string;
}

export interface ProjectSummary extends Project {
  activeKeyCount: number;
}

export interface RevokedApiKey {
  apiKey: ApiKeySummary;
  /** True when the key was already revoked; `apiKey.revokedAt` is then the original time. */
  alreadyRevoked: boolean;
}

const apiKeySummaryColumns = {
  id: apiKeys.id,
  projectId: apiKeys.projectId,
  prefix: apiKeys.prefix,
  name: apiKeys.name,
  createdAt: apiKeys.createdAt,
  revokedAt: apiKeys.revokedAt,
};

export interface ProjectSettings {
  name?: string;
  externalId?: string | null;
  timezone?: string;
  retentionDays?: number;
  analyticsEnabled?: boolean;
  reprostepsEnabled?: boolean;
  identityMode?: string;
  allowedOrigins?: string[];
}

export interface CreateProjectOptions extends ProjectSettings {
  /** The service API mints keys separately; the dashboard still gets one. */
  createKey?: boolean;
}

export async function createProject(
  db: Database,
  orgId: string,
  name: string,
  options: CreateProjectOptions = {}
): Promise<CreatedProject> {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .insert(projects)
      .values({
        orgId,
        name,
        externalId: options.externalId ?? null,
        ...(options.timezone === undefined ? {} : { timezone: options.timezone }),
        ...(options.retentionDays === undefined ? {} : { retentionDays: options.retentionDays }),
        ...(options.analyticsEnabled === undefined ? {} : { analyticsEnabled: options.analyticsEnabled }),
        ...(options.reprostepsEnabled === undefined ? {} : { reprostepsEnabled: options.reprostepsEnabled }),
        ...(options.identityMode === undefined ? {} : { identityMode: options.identityMode }),
        ...(options.allowedOrigins === undefined ? {} : { allowedOrigins: options.allowedOrigins }),
      })
      .returning();
    if (options.createKey === false) {
      return { project, key: "" };
    }
    const generated = generateApiKey();
    await tx.insert(apiKeys).values({
      projectId: project.id,
      keyHash: generated.hash,
      prefix: generated.prefix,
    });
    return { project, key: generated.key };
  });
}

// Revoked and unknown keys are indistinguishable here on purpose, so ingest
// returns the same 401 for both and never reveals that a key once existed.
export async function findProjectByApiKey(db: Database, key: string): Promise<Project | undefined> {
  const [found] = await db
    .select({ project: projects })
    .from(apiKeys)
    .innerJoin(projects, eq(apiKeys.projectId, projects.id))
    .where(and(eq(apiKeys.keyHash, hashApiKey(key)), isNull(apiKeys.revokedAt)))
    .limit(1);
  return found?.project;
}

export async function createApiKey(db: Database, projectId: string, name?: string): Promise<CreatedApiKey | undefined> {
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) {
    return undefined;
  }
  const generated = generateApiKey();
  const [apiKey] = await db
    .insert(apiKeys)
    .values({ projectId, keyHash: generated.hash, prefix: generated.prefix, name: name ?? null })
    .returning(apiKeySummaryColumns);
  return { apiKey, key: generated.key };
}

/** All projects (CLI), or one org's projects when `orgId` is given (dashboard). */
export async function listProjects(db: Database, filter: { orgId?: string } = {}): Promise<ProjectSummary[]> {
  return db
    .select({
      id: projects.id,
      orgId: projects.orgId,
      name: projects.name,
      externalId: projects.externalId,
      timezone: projects.timezone,
      retentionDays: projects.retentionDays,
      analyticsEnabled: projects.analyticsEnabled,
      reprostepsEnabled: projects.reprostepsEnabled,
      identityMode: projects.identityMode,
      allowedOrigins: projects.allowedOrigins,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
      activeKeyCount: sql<number>`count(${apiKeys.id}) filter (where ${apiKeys.revokedAt} is null)`.mapWith(Number),
    })
    .from(projects)
    .leftJoin(apiKeys, eq(apiKeys.projectId, projects.id))
    .where(filter.orgId ? eq(projects.orgId, filter.orgId) : undefined)
    .groupBy(projects.id)
    .orderBy(asc(projects.createdAt));
}

export async function listApiKeys(db: Database, projectId: string): Promise<ApiKeySummary[]> {
  return db
    .select(apiKeySummaryColumns)
    .from(apiKeys)
    .where(eq(apiKeys.projectId, projectId))
    .orderBy(asc(apiKeys.createdAt));
}

export async function revokeApiKey(db: Database, keyId: string): Promise<RevokedApiKey | undefined> {
  // Only stamp keys that aren't revoked yet, so a repeat revoke keeps the original time.
  const [revoked] = await db
    .update(apiKeys)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiKeys.id, keyId), isNull(apiKeys.revokedAt)))
    .returning(apiKeySummaryColumns);
  if (revoked) {
    return { apiKey: revoked, alreadyRevoked: false };
  }
  const [existing] = await db.select(apiKeySummaryColumns).from(apiKeys).where(eq(apiKeys.id, keyId)).limit(1);
  return existing ? { apiKey: existing, alreadyRevoked: true } : undefined;
}

// Dashboard routes look a project up through its org, so an id from another
// tenant resolves to undefined (→ 404) rather than to someone else's project.
// Callers must pass syntactically valid UUIDs.
export async function findProjectInOrg(db: Database, orgId: string, projectId: string): Promise<Project | undefined> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.orgId, orgId)))
    .limit(1);
  return project;
}

export async function findApiKeyInOrg(
  db: Database,
  orgId: string,
  projectId: string,
  keyId: string
): Promise<ApiKeySummary | undefined> {
  const [apiKey] = await db
    .select(apiKeySummaryColumns)
    .from(apiKeys)
    .innerJoin(projects, eq(apiKeys.projectId, projects.id))
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.projectId, projectId), eq(projects.orgId, orgId)))
    .limit(1);
  return apiKey;
}


export async function findProjectByExternalId(
  db: Database,
  orgId: string,
  externalId: string
): Promise<Project | undefined> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.externalId, externalId)))
    .limit(1);
  return project;
}

export async function updateProjectSettings(
  db: Database,
  projectId: string,
  settings: ProjectSettings
): Promise<Project | undefined> {
  const [project] = await db
    .update(projects)
    .set({
      ...(settings.name === undefined ? {} : { name: settings.name }),
      ...(settings.externalId === undefined ? {} : { externalId: settings.externalId }),
      ...(settings.timezone === undefined ? {} : { timezone: settings.timezone }),
      ...(settings.retentionDays === undefined ? {} : { retentionDays: settings.retentionDays }),
      ...(settings.analyticsEnabled === undefined ? {} : { analyticsEnabled: settings.analyticsEnabled }),
      ...(settings.reprostepsEnabled === undefined ? {} : { reprostepsEnabled: settings.reprostepsEnabled }),
      ...(settings.identityMode === undefined ? {} : { identityMode: settings.identityMode }),
      ...(settings.allowedOrigins === undefined ? {} : { allowedOrigins: settings.allowedOrigins }),
      updatedAt: sql`now()`,
    })
    .where(eq(projects.id, projectId))
    .returning();
  return project;
}

export interface ProjectCursor {
  createdAt: string;
  id: string;
}

export function encodeProjectCursor(cursor: ProjectCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeProjectCursor(value: string): ProjectCursor | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    return typeof parsed.createdAt === "string" && typeof parsed.id === "string"
      ? { createdAt: parsed.createdAt, id: parsed.id }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Keyset-paged project list for the service API. */
export async function listProjectsPage(
  db: Database,
  orgId: string,
  page: { limit: number; cursor?: ProjectCursor }
): Promise<{ projects: Project[]; nextCursor: string | null }> {
  const cursor = page.cursor
    ? or(
        gt(projects.createdAt, new Date(page.cursor.createdAt)),
        and(eq(projects.createdAt, new Date(page.cursor.createdAt)), gt(projects.id, page.cursor.id))
      )
    : undefined;
  const rows = await db
    .select()
    .from(projects)
    .where(cursor ? and(eq(projects.orgId, orgId), cursor) : eq(projects.orgId, orgId))
    .orderBy(asc(projects.createdAt), asc(projects.id))
    .limit(page.limit + 1);
  const hasMore = rows.length > page.limit;
  const projectsPage = hasMore ? rows.slice(0, page.limit) : rows;
  const last = projectsPage[projectsPage.length - 1];
  return {
    projects: projectsPage,
    nextCursor:
      hasMore && last
        ? encodeProjectCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
        : null,
  };
}
