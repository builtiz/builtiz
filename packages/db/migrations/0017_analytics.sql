ALTER TABLE "accounts" ADD COLUMN "analytics_off_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "deleted_accounts" ADD COLUMN "analytics_deleted_at" timestamp (3) with time zone;--> statement-breakpoint
-- Every account that exists before app analytics start begins with "Share how I use Builtiz" off (decided 4 Dec 2026):
-- its person read a privacy policy that did not count the app, so nothing about it is sent until they turn it on.
UPDATE "accounts" SET "analytics_off_at" = now();--> statement-breakpoint
-- Nothing was ever sent to PostHog for an account deleted before now, so there is nothing to delete there.
UPDATE "deleted_accounts" SET "analytics_deleted_at" = "deleted_at";
