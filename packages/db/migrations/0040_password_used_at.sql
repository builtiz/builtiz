ALTER TABLE "auth_sign_in_methods" ADD COLUMN "password_used_at" timestamp (3) with time zone;--> statement-breakpoint
-- Every password that exists before this migration is taken as its owner's: none is taken away by it.
UPDATE "auth_sign_in_methods" SET "password_used_at" = now() WHERE "method" = 'credential';
