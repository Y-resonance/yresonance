CREATE TABLE "dashboard_receipts" (
	"key" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"dashboard_id" text NOT NULL,
	"revision" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personal_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"verifier" text NOT NULL,
	"edit" boolean NOT NULL,
	"expires_at" text,
	"last_used_at" text,
	CONSTRAINT "personal_tokens_verifier_unique" UNIQUE("verifier")
);
--> statement-breakpoint
ALTER TABLE "dashboard_receipts" ADD CONSTRAINT "dashboard_receipts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_tokens" ADD CONSTRAINT "personal_tokens_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;