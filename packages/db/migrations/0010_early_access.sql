CREATE TABLE "early_access_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp (3) with time zone NOT NULL,
	"attempts" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "early_access_limits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "early_access_signups" (
	"email" text PRIMARY KEY NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"consent_text" text NOT NULL,
	"notified_at" timestamp (3) with time zone,
	CONSTRAINT "early_access_signups_email_check" CHECK ("early_access_signups"."email" = lower("early_access_signups"."email") and char_length("early_access_signups"."email") between 3 and 254)
);
--> statement-breakpoint
ALTER TABLE "early_access_signups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "early_access_limits_window_started_at_idx" ON "early_access_limits" USING btree ("window_started_at");