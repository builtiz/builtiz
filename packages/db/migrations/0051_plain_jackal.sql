ALTER TABLE "auth_users" ADD COLUMN "email_refused_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "auth_users" ADD COLUMN "email_arrived_at" timestamp (3) with time zone;