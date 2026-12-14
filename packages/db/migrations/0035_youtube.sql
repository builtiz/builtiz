CREATE TABLE "draft_network_details" (
	"draft_id" uuid NOT NULL,
	"network" text NOT NULL,
	"details" jsonb NOT NULL,
	"chosen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"chosen_by_user_id" uuid,
	CONSTRAINT "draft_network_details_draft_id_network_pk" PRIMARY KEY("draft_id","network"),
	CONSTRAINT "draft_network_details_network_check" CHECK ("draft_network_details"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'))
);
--> statement-breakpoint
ALTER TABLE "draft_network_details" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connect_starts" DROP CONSTRAINT "connect_starts_network_check";--> statement-breakpoint
ALTER TABLE "draft_media_choices" DROP CONSTRAINT "draft_media_choices_network_check";--> statement-breakpoint
ALTER TABLE "draft_media_networks" DROP CONSTRAINT "draft_media_networks_network_check";--> statement-breakpoint
ALTER TABLE "draft_versions" DROP CONSTRAINT "draft_versions_network_check";--> statement-breakpoint
ALTER TABLE "held_networks" DROP CONSTRAINT "held_networks_network_check";--> statement-breakpoint
ALTER TABLE "server_apps" DROP CONSTRAINT "server_apps_network_check";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP CONSTRAINT "social_accounts_network_check";--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "network_details" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "upload_session_url" text;--> statement-breakpoint
ALTER TABLE "draft_network_details" ADD CONSTRAINT "draft_network_details_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_network_details" ADD CONSTRAINT "draft_network_details_chosen_by_user_id_auth_users_id_fk" FOREIGN KEY ("chosen_by_user_id") REFERENCES "public"."auth_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_starts" ADD CONSTRAINT "connect_starts_network_check" CHECK ("connect_starts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "draft_media_choices" ADD CONSTRAINT "draft_media_choices_network_check" CHECK ("draft_media_choices"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "draft_media_networks" ADD CONSTRAINT "draft_media_networks_network_check" CHECK ("draft_media_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_network_check" CHECK ("draft_versions"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "held_networks" ADD CONSTRAINT "held_networks_network_check" CHECK ("held_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "server_apps" ADD CONSTRAINT "server_apps_network_check" CHECK ("server_apps"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_network_check" CHECK ("social_accounts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube'));