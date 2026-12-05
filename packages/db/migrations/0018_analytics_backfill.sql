-- Migration 0017 turned "Share how I use Builtiz" off for every account that existed then. Accounts made since,
-- before the privacy policy described app analytics, were made on the old policy too: turn theirs off as well
-- (decided 4 Dec 2026). From this migration on, a new account starts with sharing on, under the new policy.
UPDATE "accounts" SET "analytics_off_at" = now() WHERE "analytics_off_at" IS NULL;
