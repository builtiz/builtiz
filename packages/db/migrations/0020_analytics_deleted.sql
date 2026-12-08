ALTER TABLE "accounts" ADD COLUMN "analytics_deleted_at" timestamp (3) with time zone;--> statement-breakpoint
-- Migration 0017 turned sharing off for every account that existed before app analytics, all at its one `now()`,
-- the earliest `analytics_off_at` there is. Nothing was ever sent for them, so there is nothing to delete at PostHog:
-- marked with the sentinel the sweep skips, so it does not ask PostHog about the whole base. Every other account
-- turned off (by migration 0018, made while analytics may have counted it, or by its person) is asked until PostHog
-- says yes, then for 7 days.
UPDATE "accounts" SET "analytics_deleted_at" = '1970-01-01T00:00:00Z'
WHERE "analytics_off_at" = (SELECT min("analytics_off_at") FROM "accounts");
