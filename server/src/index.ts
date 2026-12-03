import path from "node:path";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { buildApp } from "./app";
import { loadDashboardConfig } from "./config";
import { createSmtpMailer } from "./email";
import { scheduleCleanup } from "./retention";
import { parseDurationMs } from "./duration";
import { emailVerificationWarning, isEmailVerificationActive } from "./email-verification";

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }

  // dist/index.js → server/dist → repo root → dashboard/dist (same layout in the Docker image).
  const dashboard = loadDashboardConfig(process.env, path.join(__dirname, "..", "..", "dashboard", "dist"));

  await runMigrations(databaseUrl);

  const db = createDb(databaseUrl);
  const app = await buildApp(db, {
    rateLimitMax: process.env.RATE_LIMIT_MAX ? Number(process.env.RATE_LIMIT_MAX) : undefined,
    rateLimitWindow: process.env.RATE_LIMIT_WINDOW,
    analyticsRateLimitMax: process.env.ANALYTICS_RATE_LIMIT_MAX ? Number(process.env.ANALYTICS_RATE_LIMIT_MAX) : undefined,
    analyticsRateLimitWindow: process.env.ANALYTICS_RATE_LIMIT_WINDOW,
    visitorHashSecret: process.env.VISITOR_HASH_SECRET,
    geoCountryHeader: process.env.GEO_COUNTRY_HEADER,
    serviceRateLimitMax: process.env.SERVICE_RATE_LIMIT_MAX ? Number(process.env.SERVICE_RATE_LIMIT_MAX) : undefined,
    bodyLimit: process.env.BODY_LIMIT_BYTES ? Number(process.env.BODY_LIMIT_BYTES) : undefined,
    logLevel: process.env.LOG_LEVEL,
    publicUrl: dashboard.publicUrl,
    signup: dashboard.signup,
    github: dashboard.github,
    trustProxy: dashboard.trustProxy,
    dashboardDir: dashboard.dashboardDir,
    mailer: dashboard.email ? createSmtpMailer(dashboard.email) : undefined,
  });

  const hasMailer = dashboard.email !== undefined;
  const warning = emailVerificationWarning(dashboard.signup, hasMailer);
  if (warning) {
    app.log.warn(warning);
  }

  if (!process.env.VISITOR_HASH_SECRET) {
    app.log.warn(
      "VISITOR_HASH_SECRET is empty: cookieless visitor keys are disabled, so unique visitors fall back to sessions"
    );
  }

  const retentionDays = process.env.RETENTION_DAYS ? Number(process.env.RETENTION_DAYS) : 90;
  const stagingTtlMs = parseDurationMs(process.env.STAGING_TTL ?? "24h");
  scheduleCleanup(db, retentionDays, isEmailVerificationActive(dashboard.signup, hasMailer), stagingTtlMs);

  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  await app.listen({ port, host: "0.0.0.0" });
}

main().catch((error) => {
  console.error("[tripcord-server] failed to start:", error);
  process.exit(1);
});
