ALTER TABLE "connect_starts" DROP CONSTRAINT "connect_starts_network_check";--> statement-breakpoint
ALTER TABLE "draft_media_choices" DROP CONSTRAINT "draft_media_choices_network_check";--> statement-breakpoint
ALTER TABLE "draft_media_networks" DROP CONSTRAINT "draft_media_networks_network_check";--> statement-breakpoint
ALTER TABLE "draft_network_details" DROP CONSTRAINT "draft_network_details_network_check";--> statement-breakpoint
ALTER TABLE "draft_versions" DROP CONSTRAINT "draft_versions_network_check";--> statement-breakpoint
ALTER TABLE "held_networks" DROP CONSTRAINT "held_networks_network_check";--> statement-breakpoint
ALTER TABLE "server_apps" DROP CONSTRAINT "server_apps_network_check";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP CONSTRAINT "social_accounts_network_check";--> statement-breakpoint
ALTER TABLE "connect_starts" ADD CONSTRAINT "connect_starts_network_check" CHECK ("connect_starts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "draft_media_choices" ADD CONSTRAINT "draft_media_choices_network_check" CHECK ("draft_media_choices"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "draft_media_networks" ADD CONSTRAINT "draft_media_networks_network_check" CHECK ("draft_media_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "draft_network_details" ADD CONSTRAINT "draft_network_details_network_check" CHECK ("draft_network_details"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "draft_versions" ADD CONSTRAINT "draft_versions_network_check" CHECK ("draft_versions"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "held_networks" ADD CONSTRAINT "held_networks_network_check" CHECK ("held_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "server_apps" ADD CONSTRAINT "server_apps_network_check" CHECK ("server_apps"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_network_check" CHECK ("social_accounts"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'));