CREATE TABLE "publishing_preferences" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"slots" jsonb NOT NULL,
	"setups" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "publishing_preferences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "publishing_preferences" ADD CONSTRAINT "publishing_preferences_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;