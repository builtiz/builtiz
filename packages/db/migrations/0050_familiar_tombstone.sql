CREATE TABLE "notice_emails" (
	"notice" text NOT NULL,
	"account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sent_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_emails_notice_user_id_pk" PRIMARY KEY("notice","user_id")
);
--> statement-breakpoint
ALTER TABLE "notice_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "failure_emailed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "past_due_emailed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "end_emailed_for" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "notice_emails" ADD CONSTRAINT "notice_emails_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_emails" ADD CONSTRAINT "notice_emails_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notice_emails_account_idx" ON "notice_emails" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "notice_emails_user_idx" ON "notice_emails" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "posts_failure_not_emailed_idx" ON "posts" USING btree ("publish_at") WHERE "posts"."status" = 'failed' and "posts"."failure_emailed_at" is null;