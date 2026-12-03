CREATE TABLE "dashboard_edit_steps" (
	"seq" serial PRIMARY KEY NOT NULL,
	"dashboard_id" text NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"stack" text NOT NULL,
	"changes" jsonb NOT NULL,
	"merge_key" text,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_presence" (
	"dashboard_id" text NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text,
	"image_url" text,
	"color" text NOT NULL,
	"last_seen_at" text NOT NULL,
	CONSTRAINT "dashboard_presence_dashboard_id_session_id_pk" PRIMARY KEY("dashboard_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "dashboard_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"dashboard_id" text NOT NULL,
	"document" jsonb NOT NULL,
	"created_by" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "widget_locks" (
	"dashboard_id" text NOT NULL,
	"widget_id" text NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"expires_at" text NOT NULL,
	CONSTRAINT "widget_locks_dashboard_id_widget_id_pk" PRIMARY KEY("dashboard_id","widget_id")
);
--> statement-breakpoint
ALTER TABLE "dashboard_edit_steps" ADD CONSTRAINT "dashboard_edit_steps_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_presence" ADD CONSTRAINT "dashboard_presence_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_versions" ADD CONSTRAINT "dashboard_versions_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "widget_locks" ADD CONSTRAINT "widget_locks_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dashboard_edit_steps_session_idx" ON "dashboard_edit_steps" USING btree ("dashboard_id","session_id","stack");--> statement-breakpoint
CREATE INDEX "dashboard_versions_dashboard_idx" ON "dashboard_versions" USING btree ("dashboard_id","created_at");