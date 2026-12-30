CREATE TABLE "metric_catalogues" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL
);
--> statement-breakpoint
DROP INDEX "library_metrics_workspace_canonical_unique";--> statement-breakpoint
ALTER TABLE "library_metrics" ADD COLUMN "data_source_id" text;--> statement-breakpoint
ALTER TABLE "metric_catalogues" ADD CONSTRAINT "metric_catalogues_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_metrics" ADD CONSTRAINT "library_metrics_data_source_id_data_sources_id_fk" FOREIGN KEY ("data_source_id") REFERENCES "public"."data_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "library_metrics_source_canonical_unique" ON "library_metrics" USING btree ("data_source_id","canonical_name");--> statement-breakpoint
CREATE UNIQUE INDEX "library_metrics_workspace_canonical_unique" ON "library_metrics" USING btree ("workspace_id","canonical_name") WHERE "library_metrics"."data_source_id" is null;