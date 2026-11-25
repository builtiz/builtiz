CREATE TABLE "saved_choices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"social_account_ids" uuid[] NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_choices_name_length_check" CHECK (char_length("saved_choices"."name") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "saved_choices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "saved_choices" ADD CONSTRAINT "saved_choices_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_choices_account_name_idx" ON "saved_choices" USING btree ("account_id",lower("name"));--> statement-breakpoint
CREATE INDEX "saved_choices_account_created_idx" ON "saved_choices" USING btree ("account_id","created_at","id");