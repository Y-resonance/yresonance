ALTER TABLE "dashboards" ADD COLUMN "rest_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboards_workspace_rest_id_idx" ON "dashboards" USING btree ("workspace_id","rest_id");