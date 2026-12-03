import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "./client";
import { events, pageviews, visits } from "./schema";

/**
 * Removes one session's analytics facts and its visit. Captures are historical
 * markers and stay, as documented in the service contract.
 */
export async function deleteSessionFacts(db: Database, projectId: string, sessionId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(pageviews).where(and(eq(pageviews.projectId, projectId), eq(pageviews.sessionId, sessionId)));
    await tx.delete(events).where(and(eq(events.projectId, projectId), eq(events.sessionId, sessionId)));
    await tx.delete(visits).where(and(eq(visits.projectId, projectId), eq(visits.sessionId, sessionId)));
  });
}

/** Removes every fact and visit for a visitor key. Captures stay. */
export async function deleteVisitorFacts(db: Database, projectId: string, visitorKey: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(pageviews)
      .where(and(eq(pageviews.projectId, projectId), eq(pageviews.visitorKey, visitorKey)));
    const visitorVisits = await tx
      .select({ id: visits.id })
      .from(visits)
      .where(and(eq(visits.projectId, projectId), eq(visits.visitorKey, visitorKey)));
    if (visitorVisits.length > 0) {
      await tx
        .delete(events)
        .where(and(eq(events.projectId, projectId), inArray(events.visitId, visitorVisits.map((visit) => visit.id))));
    }
    await tx.delete(visits).where(and(eq(visits.projectId, projectId), eq(visits.visitorKey, visitorKey)));
  });
}
