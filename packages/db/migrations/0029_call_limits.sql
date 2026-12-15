CREATE TABLE "call_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp (3) with time zone NOT NULL,
	"calls" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_limits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "call_limits_window_started_at_idx" ON "call_limits" USING btree ("window_started_at");