ALTER TABLE "subscriptions" ADD COLUMN "current_period_starts_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "stopped_at" timestamp (3) with time zone;--> statement-breakpoint
-- A plan that already ended stopped at the provider's time of its paused or canceled state (what #131 counted Free from).
UPDATE "subscriptions" SET "stopped_at" = "provider_updated_at" WHERE "status" IN ('paused', 'canceled') AND "stopped_at" IS NULL;
