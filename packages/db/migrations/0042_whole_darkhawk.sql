CREATE TABLE "sandbox_checkouts" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"billing_interval" text NOT NULL,
	"provider_transaction_id" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sandbox_checkouts_plan_check" CHECK ("sandbox_checkouts"."plan" in ('builder', 'pro')),
	CONSTRAINT "sandbox_checkouts_interval_check" CHECK ("sandbox_checkouts"."billing_interval" in ('month', 'year'))
);
--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" ADD CONSTRAINT "sandbox_checkouts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;