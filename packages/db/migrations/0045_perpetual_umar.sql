ALTER TABLE "checkout_transactions" ADD COLUMN "reference" uuid;--> statement-breakpoint
ALTER TABLE "sandbox_checkouts" ADD COLUMN "reference" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_transactions_reference_idx" ON "checkout_transactions" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "sandbox_checkouts_reference_idx" ON "sandbox_checkouts" USING btree ("reference");