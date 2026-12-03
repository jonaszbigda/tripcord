import { describe, it, expect, inject } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const MIGRATIONS = path.join(__dirname, "..", "..", "drizzle");

// A copy of the migrations folder whose journal stops before migration `idx`.
function migrationsBefore(idx: number): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tripcord-migrations-"));
  cpSync(MIGRATIONS, dir, { recursive: true });
  const journalPath = path.join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx < idx);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

// Runs `fn` against a brand-new database in the shared test container, so the
// migrations can be applied from scratch without disturbing other tests.
async function withFreshDatabase(fn: (pool: Pool) => Promise<void>, options: { timeZone?: string } = {}): Promise<void> {
  const adminUrl = inject("databaseUrl");
  const name = `migration_test_${Date.now()}`;
  const admin = new Pool({ connectionString: adminUrl });
  await admin.query(`CREATE DATABASE ${name}`);
  if (options.timeZone !== undefined) {
    // Per-database, so every pooled connection migrating this DB inherits it.
    await admin.query(`ALTER DATABASE ${name} SET timezone = '${options.timeZone}'`);
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const pool = new Pool({ connectionString: url.toString() });
  try {
    await fn(pool);
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE ${name}`);
    await admin.end();
  }
}

describe("org migration (0002)", () => {
  it("moves projects that existed before orgs into a single Default org", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(2);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      await pool.query(`INSERT INTO projects (name) VALUES ('legacy-a'), ('legacy-b')`);

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const orgs = await pool.query<{ id: string; name: string }>(`SELECT id, name FROM orgs`);
      expect(orgs.rows).toHaveLength(1);
      expect(orgs.rows[0].name).toBe("Default");
      const projects = await pool.query<{ org_id: string }>(`SELECT org_id FROM projects ORDER BY name`);
      expect(projects.rows.map((row) => row.org_id)).toEqual([orgs.rows[0].id, orgs.rows[0].id]);
    });
  });

  it("creates no org on an empty database and leaves projects.org_id NOT NULL", async () => {
    await withFreshDatabase(async (pool) => {
      await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });

      const orgs = await pool.query(`SELECT 1 FROM orgs`);
      expect(orgs.rows).toHaveLength(0);
      const column = await pool.query<{ is_nullable: string }>(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'projects' AND column_name = 'org_id'`
      );
      expect(column.rows[0].is_nullable).toBe("NO");
    });
  });
});

describe("tags migration (0003)", () => {
  it("gives existing timelines an empty tags array", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(3);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      const org = await pool.query<{ id: string }>(`INSERT INTO orgs (name) VALUES ('o') RETURNING id`);
      const project = await pool.query<{ id: string }>(
        `INSERT INTO projects (org_id, name) VALUES ($1, 'p') RETURNING id`,
        [org.rows[0].id]
      );
      await pool.query(
        `INSERT INTO timelines (project_id, session_id, reason_type, reason, events, meta)
         VALUES ($1, 's', 'manual', '{"type":"manual"}', '[]', '{"url":"u","userAgent":"a","capturedAt":1}')`,
        [project.rows[0].id]
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const rows = await pool.query<{ tags: string[] }>(`SELECT tags FROM captures`);
      expect(rows.rows).toEqual([{ tags: [] }]);
    });
  });
});

describe("hosted beta migration (0004)", () => {
  it("keeps existing invites and makes org_id and created_by nullable", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(4);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      const user = await pool.query<{ id: string }>(`INSERT INTO users (email, name) VALUES ('a@example.com', 'A') RETURNING id`);
      const org = await pool.query<{ id: string }>(`INSERT INTO orgs (name) VALUES ('Acme') RETURNING id`);
      await pool.query(
        `INSERT INTO invites (org_id, token_hash, role, created_by, expires_at) VALUES ($1, 'h', 'member', $2, now())`,
        [org.rows[0].id, user.rows[0].id]
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const invites = await pool.query<{ org_id: string }>(`SELECT org_id FROM invites`);
      expect(invites.rows).toEqual([{ org_id: org.rows[0].id }]);
      const columns = await pool.query<{ column_name: string; is_nullable: string }>(
        `SELECT column_name, is_nullable FROM information_schema.columns
         WHERE table_name = 'invites' AND column_name IN ('org_id', 'created_by') ORDER BY column_name`
      );
      expect(columns.rows).toEqual([
        { column_name: "created_by", is_nullable: "YES" },
        { column_name: "org_id", is_nullable: "YES" },
      ]);
      const resets = await pool.query(`SELECT 1 FROM password_resets`);
      expect(resets.rows).toHaveLength(0);
    });
  });
});

describe("email verification migration (0005)", () => {
  it("marks every existing user verified at their signup time", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(5);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      await pool.query(
        `INSERT INTO users (email, name, created_at) VALUES ('a@example.com', 'A', '2026-09-01 10:00:00'), ('b@example.com', 'B', '2026-09-02 11:00:00')`
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const rows = await pool.query<{ same: boolean }>(`SELECT email_verified_at = created_at AS same FROM users`);
      expect(rows.rows).toEqual([{ same: true }, { same: true }]);
    });
  });
});

describe("password reset email migration (0006)", () => {
  it("fills in the address of verified users' links and drops unverified users' pending ones", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(6);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      const users = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, email_verified_at) VALUES ('ana@example.com', 'Ana', now()), ('new@example.com', 'New', NULL) RETURNING id`
      );
      const [ana, unverified] = users.rows.map((row) => row.id);
      await pool.query(
        `INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES ('ana', $1, now(), now() + interval '1 hour'), ('new', $2, now(), now() + interval '1 hour')`,
        [ana, unverified]
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const rows = await pool.query<{ token_hash: string; email: string }>(`SELECT token_hash, email FROM password_resets`);
      expect(rows.rows).toEqual([{ token_hash: "ana", email: "ana@example.com" }]);
      const column = await pool.query<{ is_nullable: string }>(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'password_resets' AND column_name = 'email'`
      );
      expect(column.rows[0].is_nullable).toBe("NO");
    });
  });
});

describe("sessions migration (0008)", () => {
  it("converts timelines into one deduped session and one capture each, and drops timelines", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(7);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      const org = await pool.query<{ id: string }>(`INSERT INTO orgs (name) VALUES ('o') RETURNING id`);
      const project = await pool.query<{ id: string }>(
        `INSERT INTO projects (org_id, name) VALUES ($1, 'p') RETURNING id`,
        [org.rows[0].id]
      );
      await pool.query(
        `INSERT INTO timelines (project_id, session_id, reason_type, reason, events, meta, tags) VALUES
          ($1, 's', 'error', '{"type":"error","name":"E"}', '[{"timestamp":1,"type":"custom","name":"a"},{"timestamp":2,"type":"custom","name":"b"}]', '{"url":"https://x","userAgent":"ua","capturedAt":1700000000000}', ARRAY['checkout']),
          ($1, 's', 'manual', '{"type":"manual","name":"m"}', '[{"timestamp":2,"type":"custom","name":"b"},{"timestamp":3,"type":"custom","name":"c"}]', '{"url":"https://x","userAgent":"ua","capturedAt":1700000000000}', '{}')`,
        [project.rows[0].id]
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const sessions = await pool.query<{ timeline: { name: string; source: string }[] }>(`SELECT timeline FROM visits`);
      expect(sessions.rows).toHaveLength(1);
      expect(sessions.rows[0].timeline.map((e) => e.name)).toEqual(["a", "b", "c"]);
      expect(sessions.rows[0].timeline.every((e) => e.source === "browser")).toBe(true);

      const captures = await pool.query(`SELECT 1 FROM captures`);
      expect(captures.rows).toHaveLength(2);

      // capturedAt is epoch ms; the wall clock must be UTC regardless of the
      // database's timezone (this DB runs in Europe/Warsaw).
      const occurred = await pool.query<{ at: string }>(
        `SELECT to_char(occurred_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at FROM captures ORDER BY received_at LIMIT 1`
      );
      expect(occurred.rows[0].at).toBe("2023-11-14T22:13:20");

      const gone = await pool.query<{ t: string | null }>(`SELECT to_regclass('timelines') AS t`);
      expect(gone.rows[0].t).toBeNull();
    }, { timeZone: "Europe/Warsaw" });
  });
});

describe("analytics migration (0009)", () => {
  it("keeps captures and their timeline while backfilling visit analytics fields", async () => {
    await withFreshDatabase(async (pool) => {
      const db = drizzle(pool);
      const before = migrationsBefore(9);
      try {
        await migrate(db, { migrationsFolder: before });
      } finally {
        rmSync(before, { recursive: true, force: true });
      }
      const org = await pool.query<{ id: string }>(`INSERT INTO orgs (name) VALUES ('o') RETURNING id`);
      const project = await pool.query<{ id: string }>(
        `INSERT INTO projects (org_id, name) VALUES ($1, 'p') RETURNING id`,
        [org.rows[0].id]
      );
      const pid = project.rows[0].id;
      await pool.query(
        `INSERT INTO timeline_sessions (project_id, session_id, events, created_at, updated_at)
         VALUES ($1, 's', '[{"timestamp":1,"type":"custom","name":"a"}]', '2026-01-01 10:00:00', '2026-01-01 10:05:00')`,
        [pid]
      );
      await pool.query(
        `INSERT INTO captures (project_id, session_id, reason_type, reason, meta, tags, occurred_at, received_at) VALUES
          ($1, 's', 'error', '{"type":"error"}', '{"url":"https://shop.example.com/a","userAgent":"ua-a","capturedAt":1}', ARRAY['checkout'], '2026-01-01 10:01:00', '2026-01-01 10:01:00'),
          ($1, 's', 'manual', '{"type":"manual"}', '{"url":"https://shop.example.com/b","userAgent":"ua-b","capturedAt":2}', ARRAY['checkout','paid'], '2026-01-01 10:02:00', '2026-01-01 10:02:00')`,
        [pid]
      );

      await migrate(db, { migrationsFolder: MIGRATIONS });

      const rows = await pool.query<{
        timeline: { name: string }[];
        capture_count: number;
        pageview_count: number;
        entry_url: string;
        user_agent: string;
        tags: string[];
        started_at: string;
      }>(`SELECT timeline, capture_count, pageview_count, entry_url, user_agent, tags, to_char(started_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS started_at FROM visits`);
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].timeline.map((e) => e.name)).toEqual(["a"]);
      expect(rows.rows[0].capture_count).toBe(2);
      expect(rows.rows[0].pageview_count).toBe(0);
      expect(rows.rows[0].entry_url).toBe("https://shop.example.com/a");
      expect(rows.rows[0].user_agent).toBe("ua-b");
      expect(rows.rows[0].tags.sort()).toEqual(["checkout", "paid"]);
      expect(rows.rows[0].started_at).toBe("2026-01-01T10:00:00");

      const captures = await pool.query(`SELECT 1 FROM captures`);
      expect(captures.rows).toHaveLength(2);
      const tables = await pool.query<{ t: string | null }>(
        `SELECT to_regclass('pageviews')::text AS t UNION ALL SELECT to_regclass('events')::text UNION ALL SELECT to_regclass('service_tokens')::text`
      );
      expect(tables.rows.every((row) => row.t !== null)).toBe(true);
    });
  });
});
