ALTER TABLE "assistants" ADD COLUMN "connected_at" timestamp (3) with time zone;--> statement-breakpoint
-- An assistant whose app connected before this column existed: it called Builtiz, or it holds a live key made since
-- its row (the rule Settings used until now). Marked at its Allow, as Settings showed it. A row whose app never
-- finished signing in stays empty: Settings no longer shows it, and the worker's sweep deletes it once its 15 minutes
-- are over. Tokens are compared from the row's whole second less 5 seconds, as the library stamps them in whole seconds.
UPDATE "assistants" a SET "connected_at" = a."created_at"
WHERE a."connected_at" IS NULL AND (
  a."last_used_at" IS NOT NULL
  OR EXISTS (SELECT 1 FROM "auth_oauth_access_tokens" t WHERE t."client_id" = a."client_id" AND t."user_id" = a."user_id" AND t."revoked_at" IS NULL
    AND t."created_at" >= date_trunc('second', a."created_at") - interval '5 seconds')
  OR EXISTS (SELECT 1 FROM "auth_oauth_refresh_tokens" r WHERE r."client_id" = a."client_id" AND r."user_id" = a."user_id" AND r."revoked_at" IS NULL
    AND r."created_at" >= date_trunc('second', a."created_at") - interval '5 seconds')
);
