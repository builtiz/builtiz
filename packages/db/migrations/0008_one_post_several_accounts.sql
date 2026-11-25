CREATE TABLE "draft_social_accounts" (
	"draft_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_social_accounts_draft_id_social_account_id_pk" PRIMARY KEY("draft_id","social_account_id")
);
--> statement-breakpoint
ALTER TABLE "draft_social_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "draft_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"network" text NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "draft_versions_network_check" CHECK ("draft_versions"."network" in ('bluesky', 'linkedin')),
	CONSTRAINT "draft_versions_text_length_check" CHECK (char_length("draft_versions"."text") <= 10000)
);
--> statement-breakpoint
ALTER TABLE "draft_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "posts_draft_live_idx";--> statement-breakpoint
DROP INDEX "posts_account_status_idx";--> statement-breakpoint
ALTER TABLE "draft_social_accounts" ADD CONSTRAINT "draft_social_accounts_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_social_accounts" ADD CONSTRAINT "draft_social_accounts_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "draft_social_accounts_social_account_idx" ON "draft_social_accounts" USING btree ("social_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "draft_versions_draft_network_idx" ON "draft_versions" USING btree ("draft_id","network");--> statement-breakpoint
CREATE UNIQUE INDEX "posts_draft_live_idx" ON "posts" USING btree ("draft_id",coalesce("social_account_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "posts"."status" <> 'canceled';--> statement-breakpoint
CREATE INDEX "posts_account_status_idx" ON "posts" USING btree ("account_id","status","draft_id");--> statement-breakpoint
-- A draft scheduled on a social account before this answers that account as chosen, first posted first.
INSERT INTO "draft_social_accounts" ("draft_id", "social_account_id", "created_at") SELECT "draft_id", "social_account_id", min("created_at") FROM "posts" WHERE "status" <> 'canceled' AND "social_account_id" IS NOT NULL GROUP BY "draft_id", "social_account_id" ON CONFLICT DO NOTHING;
