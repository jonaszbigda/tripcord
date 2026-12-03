-- Rename the reprostep session to the shared visit model, then extend it with
-- analytics dimensions. Everything here preserves existing captures.
ALTER TABLE "timeline_sessions" RENAME TO "visits";
ALTER TABLE "visits" RENAME COLUMN "events" TO "timeline";
ALTER TABLE "visits" RENAME CONSTRAINT "timeline_sessions_project_session_uq" TO "visits_project_session_uq";
DROP INDEX IF EXISTS "timeline_sessions_project_updated_idx";
--> statement-breakpoint
ALTER TABLE "projects"
	ADD COLUMN "external_id" text,
	ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL,
	ADD COLUMN "retention_days" integer DEFAULT 90 NOT NULL,
	ADD COLUMN "analytics_enabled" boolean DEFAULT true NOT NULL,
	ADD COLUMN "reprosteps_enabled" boolean DEFAULT true NOT NULL,
	ADD COLUMN "identity_mode" text DEFAULT 'cookieless' NOT NULL,
	ADD COLUMN "allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL,
	ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "name" text;
--> statement-breakpoint
ALTER TABLE "visits"
	ADD COLUMN "visitor_key" text,
	ADD COLUMN "started_at" timestamp DEFAULT now() NOT NULL,
	ADD COLUMN "last_seen_at" timestamp DEFAULT now() NOT NULL,
	ADD COLUMN "ended_at" timestamp,
	ADD COLUMN "entry_path" text,
	ADD COLUMN "exit_path" text,
	ADD COLUMN "entry_url" text,
	ADD COLUMN "pageview_count" integer DEFAULT 0 NOT NULL,
	ADD COLUMN "custom_event_count" integer DEFAULT 0 NOT NULL,
	ADD COLUMN "capture_count" integer DEFAULT 0 NOT NULL,
	ADD COLUMN "duration_ms" integer,
	ADD COLUMN "channel" text,
	ADD COLUMN "source" text,
	ADD COLUMN "medium" text,
	ADD COLUMN "campaign" text,
	ADD COLUMN "term" text,
	ADD COLUMN "content" text,
	ADD COLUMN "referrer" text,
	ADD COLUMN "referrer_host" text,
	ADD COLUMN "device_type" text,
	ADD COLUMN "browser" text,
	ADD COLUMN "os" text,
	ADD COLUMN "country" text,
	ADD COLUMN "language" text,
	ADD COLUMN "user_agent" text,
	ADD COLUMN "is_bot" boolean DEFAULT false NOT NULL,
	ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL,
	ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
-- Backfill the visit fields we can derive from existing captures. Old
-- reprostep events stay in `visits.timeline`; they are not analytics events.
UPDATE "visits" v
SET
	started_at = v.created_at,
	last_seen_at = v.updated_at,
	capture_count = c.capture_count,
	entry_url = c.entry_url,
	user_agent = c.user_agent,
	tags = c.tags
FROM (
	SELECT
		project_id,
		session_id,
		count(DISTINCT captures.id)::int AS capture_count,
		(array_agg(meta->>'url' ORDER BY received_at ASC))[1] AS entry_url,
		(array_agg(meta->>'userAgent' ORDER BY received_at DESC))[1] AS user_agent,
		coalesce(array_agg(DISTINCT t.tag) FILTER (WHERE t.tag IS NOT NULL), '{}'::text[]) AS tags
	FROM "captures"
	LEFT JOIN LATERAL unnest("captures"."tags") AS t(tag) ON TRUE
	GROUP BY project_id, session_id
) c
WHERE v.project_id = c.project_id AND v.session_id = c.session_id;
--> statement-breakpoint
CREATE TABLE "pageviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"session_id" text NOT NULL,
	"client_id" text NOT NULL,
	"visitor_key" text,
	"path" text NOT NULL,
	"url" text NOT NULL,
	"title" text,
	"referrer" text,
	"referrer_host" text,
	"channel" text,
	"source" text,
	"medium" text,
	"campaign" text,
	"term" text,
	"content" text,
	"device_type" text,
	"browser" text,
	"os" text,
	"country" text,
	"language" text,
	"occurred_at" timestamp NOT NULL,
	"received_at" timestamp DEFAULT now() NOT NULL,
	"duration_ms" integer,
	"is_bot" boolean DEFAULT false NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "pageviews_project_client_uq" UNIQUE("project_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"session_id" text NOT NULL,
	"client_id" text NOT NULL,
	"occurred_at" timestamp NOT NULL,
	"received_at" timestamp DEFAULT now() NOT NULL,
	"type" text DEFAULT 'custom' NOT NULL,
	"name" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "events_project_client_uq" UNIQUE("project_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "service_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_used_at" timestamp,
	"revoked_at" timestamp,
	CONSTRAINT "service_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "pageviews" ADD CONSTRAINT "pageviews_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pageviews" ADD CONSTRAINT "pageviews_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "events" ADD CONSTRAINT "events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "events" ADD CONSTRAINT "events_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "service_tokens" ADD CONSTRAINT "service_tokens_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "service_tokens" ADD CONSTRAINT "service_tokens_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "projects_org_external_uq" ON "projects" USING btree ("org_id","external_id");
CREATE INDEX "visits_project_started_idx" ON "visits" USING btree ("project_id","started_at");
CREATE INDEX "visits_project_last_seen_idx" ON "visits" USING btree ("project_id","last_seen_at");
CREATE INDEX "visits_project_visitor_idx" ON "visits" USING btree ("project_id","visitor_key");
CREATE INDEX "visits_project_channel_idx" ON "visits" USING btree ("project_id","channel");
CREATE INDEX "pageviews_project_occurred_idx" ON "pageviews" USING btree ("project_id","occurred_at");
CREATE INDEX "pageviews_project_path_idx" ON "pageviews" USING btree ("project_id","path","occurred_at");
CREATE INDEX "pageviews_project_visitor_idx" ON "pageviews" USING btree ("project_id","visitor_key","occurred_at");
CREATE INDEX "pageviews_project_session_idx" ON "pageviews" USING btree ("project_id","session_id");
CREATE INDEX "pageviews_visit_idx" ON "pageviews" USING btree ("visit_id");
CREATE INDEX "events_project_occurred_idx" ON "events" USING btree ("project_id","occurred_at");
CREATE INDEX "events_project_name_idx" ON "events" USING btree ("project_id","name","occurred_at");
CREATE INDEX "events_project_session_idx" ON "events" USING btree ("project_id","session_id");
CREATE INDEX "events_visit_idx" ON "events" USING btree ("visit_id");
CREATE INDEX "service_tokens_org_idx" ON "service_tokens" USING btree ("org_id");
