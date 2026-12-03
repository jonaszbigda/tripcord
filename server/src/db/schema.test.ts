import { describe, it, expect, beforeEach } from "vitest";
import { sql } from "drizzle-orm";
import { createTestOrg, getTestDb, resetDb } from "../../test/db";
import { apiKeys, projects } from "./schema";

describe("schema wiring", () => {
  beforeEach(async () => {
    await resetDb(getTestDb());
  });

  it("can insert a project with an api key row and read both back", async () => {
    const db = getTestDb();

    const org = await createTestOrg(db);
    const [inserted] = await db.insert(projects).values({ name: "test project", orgId: org.id }).returning();
    await db.insert(apiKeys).values({ projectId: inserted.id, keyHash: "hash-123", prefix: "tpk_prefix12" });

    const found = await db.query.projects.findFirst({
      where: (p, { eq }) => eq(p.id, inserted.id),
    });
    const key = await db.query.apiKeys.findFirst({
      where: (k, { eq }) => eq(k.projectId, inserted.id),
    });

    expect(found?.name).toBe("test project");
    expect(key?.keyHash).toBe("hash-123");
    expect(key?.revokedAt).toBeNull();
  });
});


describe("privacy invariants", () => {
  it("has no IP-address column anywhere", async () => {
    const db = getTestDb();
    const result = await db.execute<{ table_name: string; column_name: string }>(sql`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          lower(column_name) = 'ip'
          OR lower(column_name) LIKE '%ip_address%'
          OR lower(column_name) LIKE 'client_ip%'
          OR lower(column_name) LIKE '%remote_addr%'
        )
    `);
    expect(result.rows).toEqual([]);
  });
});
