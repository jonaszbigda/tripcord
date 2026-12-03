import { sql } from "drizzle-orm";
import type { Database } from "./db/client";
import { captures, events, pageviews, visits } from "./db/schema";
import { pruneStagedVisits } from "./db/visits";
import { deleteStalePasswordResets } from "./db/password-resets";
import { deleteExpiredSessions } from "./db/sessions";
import { deleteStaleEmailVerifications } from "./db/email-verifications";
import { deleteUnverifiedAccounts } from "./email-verification";

/**
 * Deletes each fact table by its own project's retention override, falling back
 * to the deployment default. Callers must delete pageviews and events before
 * visits (their foreign keys point at the visit).
 */
async function cleanupTable(
  db: Database,
  table: typeof pageviews | typeof events | typeof visits | typeof captures,
  column: "occurredAt" | "lastSeenAt" | "receivedAt",
  defaultRetentionDays: number
): Promise<number> {
  const columnSql = sql.identifier(
    column === "occurredAt" ? "occurred_at" : column === "lastSeenAt" ? "last_seen_at" : "received_at"
  );
  const tableSql = sql.identifier(table === pageviews ? "pageviews" : table === events ? "events" : table === visits ? "visits" : "captures");
  const result = await db.execute(sql`
    DELETE FROM ${tableSql} t
    USING projects p
    WHERE t.project_id = p.id
      AND t.${columnSql} < (now() - make_interval(days => coalesce(p.retention_days, ${defaultRetentionDays})))::timestamp
  `);
  return result.rowCount ?? 0;
}

export const cleanupOldPageviews = (db: Database, defaultRetentionDays: number): Promise<number> =>
  cleanupTable(db, pageviews, "occurredAt", defaultRetentionDays);

export const cleanupOldEvents = (db: Database, defaultRetentionDays: number): Promise<number> =>
  cleanupTable(db, events, "occurredAt", defaultRetentionDays);

export const cleanupOldVisits = (db: Database, defaultRetentionDays: number): Promise<number> =>
  cleanupTable(db, visits, "lastSeenAt", defaultRetentionDays);

export const cleanupOldCaptures = (db: Database, defaultRetentionDays: number): Promise<number> =>
  cleanupTable(db, captures, "receivedAt", defaultRetentionDays);

export async function runCleanup(
  db: Database,
  retentionDays: number,
  emailVerification: boolean,
  stagingTtlMs: number
): Promise<void> {
  // One failing step doesn't stop the others; the failures are thrown together at the end.
  const results = await Promise.allSettled([
    // Children before the visit: pageviews and events have FKs to visits.
    cleanupOldPageviews(db, retentionDays),
    cleanupOldEvents(db, retentionDays),
    cleanupOldVisits(db, retentionDays),
    cleanupOldCaptures(db, retentionDays),
    // Visits that only staged events go after the staging window; captures stay.
    pruneStagedVisits(db, stagingTtlMs),
    deleteExpiredSessions(db),
    deleteStalePasswordResets(db),
    deleteStaleEmailVerifications(db),
  ]);
  const errors: unknown[] = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  // Only while verification is on: after a switch back to invite-only, the
  // unverified users can use the app and must not be deleted.
  if (emailVerification) {
    try {
      const { skipped } = await deleteUnverifiedAccounts(db);
      for (const userId of skipped) {
        console.warn(`[tripcord-server] kept unverified user ${userId}: only owner of an org with other members`);
      }
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `${errors.length} cleanup step(s) failed`);
  }
}

export function scheduleCleanup(
  db: Database,
  retentionDays: number,
  emailVerification: boolean,
  stagingTtlMs: number,
  intervalMs: number = 24 * 60 * 60 * 1000
): ReturnType<typeof setInterval> {
  const run = () => {
    runCleanup(db, retentionDays, emailVerification, stagingTtlMs).catch((error: unknown) => {
      console.error("[tripcord-server] cleanup job failed:", error);
    });
  };

  // Run once immediately at boot, not just on the interval — otherwise any
  // deployment that restarts more often than `intervalMs` (default 24h)
  // never enforces retention at all.
  run();
  return setInterval(run, intervalMs);
}
