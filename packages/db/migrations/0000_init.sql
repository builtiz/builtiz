CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text DEFAULT 'local' NOT NULL,
	"text" text NOT NULL,
	"network" text DEFAULT 'fake' NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"publish_at" timestamp with time zone NOT NULL,
	"not_before" timestamp with time zone,
	"requeued_at" timestamp with time zone,
	"posted_at" timestamp with time zone,
	"external_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posts_status_check" CHECK ("posts"."status" in ('scheduled', 'publishing', 'posted', 'failed', 'unconfirmed'))
);
--> statement-breakpoint
CREATE TABLE "publish_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"phase" text DEFAULT 'preparing' NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"armed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"error" text,
	CONSTRAINT "publish_attempts_phase_check" CHECK ("publish_attempts"."phase" in ('preparing', 'sending', 'done', 'abandoned')),
	CONSTRAINT "publish_attempts_outcome_check" CHECK ("publish_attempts"."outcome" is null or "publish_attempts"."outcome" in ('posted', 'not_sent', 'rejected', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "publish_attempts" ADD CONSTRAINT "publish_attempts_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_status_publish_at_idx" ON "posts" USING btree ("status","publish_at");--> statement-breakpoint
CREATE INDEX "publish_attempts_post_id_idx" ON "publish_attempts" USING btree ("post_id");