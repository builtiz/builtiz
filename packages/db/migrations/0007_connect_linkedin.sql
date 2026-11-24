CREATE TABLE "connect_starts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"network" text NOT NULL,
	"state_hash" text NOT NULL,
	"social_account_id" uuid,
	"return_path" text DEFAULT '/social-accounts' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connect_starts_network_check" CHECK ("connect_starts"."network" in ('bluesky', 'linkedin'))
);
--> statement-breakpoint
ALTER TABLE "connect_starts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "social_accounts" DROP CONSTRAINT "social_accounts_network_check";--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "sign_in_ends_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "sign_in_reminder" text;--> statement-breakpoint
ALTER TABLE "connect_starts" ADD CONSTRAINT "connect_starts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_starts" ADD CONSTRAINT "connect_starts_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connect_starts_state_hash_idx" ON "connect_starts" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "connect_starts_created_at_idx" ON "connect_starts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "social_accounts_sign_in_ends_at_idx" ON "social_accounts" USING btree ("sign_in_ends_at") WHERE "social_accounts"."status" = 'connected' and "social_accounts"."sign_in_ends_at" is not null;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_sign_in_reminder_check" CHECK ("social_accounts"."sign_in_reminder" is null or "social_accounts"."sign_in_reminder" in ('week', 'day'));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_network_check" CHECK ("social_accounts"."network" in ('bluesky', 'linkedin'));