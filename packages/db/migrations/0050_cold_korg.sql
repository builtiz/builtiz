CREATE TABLE "terms_change_emails" (
	"change" text NOT NULL,
	"account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sent_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terms_change_emails_change_user_id_pk" PRIMARY KEY("change","user_id")
);
--> statement-breakpoint
ALTER TABLE "terms_change_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "failure_told_at" timestamp (3) with time zone;--> statement-breakpoint
-- Posts that failed before this email existed: their owners are not written to about them now.
UPDATE "posts" SET "failure_told_at" = now() WHERE "status" = 'failed';--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "past_due_told_for" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "end_told_for" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "terms_change_emails" ADD CONSTRAINT "terms_change_emails_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_change_emails" ADD CONSTRAINT "terms_change_emails_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "terms_change_emails_account_idx" ON "terms_change_emails" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "terms_change_emails_user_idx" ON "terms_change_emails" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "posts_failure_not_told_idx" ON "posts" USING btree ("publish_at") WHERE "posts"."status" = 'failed' and "posts"."failure_told_at" is null;
