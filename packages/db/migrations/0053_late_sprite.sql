CREATE TABLE "post_templates" (
	"account_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"name" text,
	"text" text,
	"deleted_at" timestamp (3) with time zone,
	CONSTRAINT "post_templates_account_id_id_pk" PRIMARY KEY("account_id","id"),
	CONSTRAINT "post_templates_content_check" CHECK (
      ("post_templates"."deleted_at" is null and "post_templates"."name" is not null and "post_templates"."text" is not null
        and char_length("post_templates"."name") between 1 and 60 and char_length("post_templates"."text") between 1 and 10000)
      or ("post_templates"."deleted_at" is not null and "post_templates"."name" is null and "post_templates"."text" is null)
    )
);
--> statement-breakpoint
ALTER TABLE "post_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "post_templates" ADD CONSTRAINT "post_templates_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "post_templates_account_name_idx" ON "post_templates" USING btree ("account_id",lower("name")) WHERE "post_templates"."deleted_at" is null;