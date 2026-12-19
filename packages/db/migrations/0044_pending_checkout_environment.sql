ALTER TABLE "sandbox_checkouts" ADD COLUMN "provider_env" text DEFAULT 'sandbox' NOT NULL;
--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" DROP CONSTRAINT "sandbox_checkouts_pkey";
--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" ADD CONSTRAINT "sandbox_checkouts_account_id_provider_env_pk" PRIMARY KEY("account_id","provider_env");
--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" ADD CONSTRAINT "sandbox_checkouts_env_check" CHECK ("sandbox_checkouts"."provider_env" in ('sandbox', 'live'));
