CREATE TABLE "social_account_secrets" (
	"social_account_id" uuid PRIMARY KEY NOT NULL,
	"secrets" text NOT NULL,
	"renewed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_account_secrets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "social_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"network" text NOT NULL,
	"network_account_id" text NOT NULL,
	"handle" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"server_url" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"problem" text,
	"connected_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_accounts_network_check" CHECK ("social_accounts"."network" in ('bluesky')),
	CONSTRAINT "social_accounts_status_check" CHECK ("social_accounts"."status" in ('connected', 'needs_reconnecting', 'disconnected'))
);
--> statement-breakpoint
ALTER TABLE "social_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "posts" DROP CONSTRAINT "posts_status_check";--> statement-breakpoint
ALTER TABLE "publish_attempts" DROP CONSTRAINT "publish_attempts_outcome_check";--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "social_account_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "post_key" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "problem" text;--> statement-breakpoint
ALTER TABLE "social_account_secrets" ADD CONSTRAINT "social_account_secrets_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_accounts_account_network_idx" ON "social_accounts" USING btree ("account_id","network","network_account_id");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_social_account_status_idx" ON "posts" USING btree ("social_account_id","status") WHERE "posts"."social_account_id" is not null;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_status_check" CHECK ("posts"."status" in ('scheduled', 'publishing', 'posted', 'failed', 'unconfirmed', 'canceled', 'on_hold'));--> statement-breakpoint
ALTER TABLE "publish_attempts" ADD CONSTRAINT "publish_attempts_outcome_check" CHECK ("publish_attempts"."outcome" is null or "publish_attempts"."outcome" in ('posted', 'not_sent', 'rejected', 'unknown', 'auth', 'limited'));