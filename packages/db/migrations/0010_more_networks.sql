CREATE TABLE "held_networks" (
	"network" text PRIMARY KEY NOT NULL,
	"held_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"retry_at" timestamp (3) with time zone NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"owner_told_at" timestamp (3) with time zone,
	CONSTRAINT "held_networks_network_check" CHECK ("held_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads'))
);
--> statement-breakpoint
ALTER TABLE "held_networks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "server_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"network" text NOT NULL,
	"server_url" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text NOT NULL,
	"return_to" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "server_apps_network_check" CHECK ("server_apps"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads'))
);
--> statement-breakpoint
ALTER TABLE "server_apps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connect_starts" DROP CONSTRAINT "connect_starts_network_check";--> statement-breakpoint
ALTER TABLE "draft_versions" DROP CONSTRAINT "draft_versions_network_check";--> statement-breakpoint
ALTER TABLE "publish_attempts" DROP CONSTRAINT "publish_attempts_outcome_check";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP CONSTRAINT "social_accounts_network_check";--> statement-breakpoint
ALTER TABLE "connect_starts" ADD COLUMN "server_url" text;--> statement-breakpoint
ALTER TABLE "connect_starts" ADD COLUMN "code_verifier" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "text_max" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "server_apps_network_server_url_idx" ON "server_apps" USING btree ("network","server_url");--> statement-breakpoint
CREATE INDEX "posts_social_account_publish_at_idx" ON "posts" USING btree ("social_account_id","publish_at") WHERE "posts"."social_account_id" is not null and "posts"."status" <> 'canceled';--> statement-breakpoint
ALTER TABLE "connect_starts" ADD CONSTRAINT "connect_starts_network_check" CHECK ("connect_starts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads'));--> statement-breakpoint
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_network_check" CHECK ("draft_versions"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads'));--> statement-breakpoint
ALTER TABLE "publish_attempts" ADD CONSTRAINT "publish_attempts_outcome_check" CHECK ("publish_attempts"."outcome" is null or "publish_attempts"."outcome" in ('posted', 'not_sent', 'rejected', 'unknown', 'auth', 'limited', 'held_by_builtiz'));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_text_max_check" CHECK ("social_accounts"."text_max" is null or "social_accounts"."text_max" between 1 and 100000);--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_network_check" CHECK ("social_accounts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads'));