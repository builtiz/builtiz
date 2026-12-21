CREATE TABLE "checkout_transactions" (
	"account_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_env" text NOT NULL,
	"provider_transaction_id" text NOT NULL,
	"plan" text NOT NULL,
	"billing_interval" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_transactions_provider_provider_env_provider_transaction_id_pk" PRIMARY KEY("provider","provider_env","provider_transaction_id"),
	CONSTRAINT "checkout_transactions_provider_check" CHECK ("checkout_transactions"."provider" in ('paddle', 'dodo')),
	CONSTRAINT "checkout_transactions_env_check" CHECK ("checkout_transactions"."provider_env" in ('sandbox', 'live')),
	CONSTRAINT "checkout_transactions_plan_check" CHECK ("checkout_transactions"."plan" in ('builder', 'pro')),
	CONSTRAINT "checkout_transactions_interval_check" CHECK ("checkout_transactions"."billing_interval" in ('month', 'year'))
);
--> statement-breakpoint
ALTER TABLE "checkout_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "checkout_transactions" ADD CONSTRAINT "checkout_transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checkout_transactions_account_idx" ON "checkout_transactions" USING btree ("account_id");
--> statement-breakpoint
-- Keep earlier server-recorded checkouts. If two accounts somehow hold the same id, require reconciliation.
INSERT INTO "checkout_transactions" ("account_id", "provider", "provider_env", "provider_transaction_id", "plan", "billing_interval", "created_at")
SELECT "account_id", 'paddle', 'sandbox', "provider_transaction_id", "plan", "billing_interval", "created_at"
FROM (
  SELECT *, count(*) OVER (PARTITION BY "provider_transaction_id") AS "owners"
  FROM "sandbox_checkouts"
  WHERE "provider_transaction_id" ~ '^txn_[a-z0-9]{26}$'
) AS "recorded"
WHERE "owners" = 1;
