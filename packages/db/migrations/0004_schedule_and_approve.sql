ALTER TABLE "posts" DROP CONSTRAINT "posts_status_check";--> statement-breakpoint
ALTER TABLE "posts" ALTER COLUMN "account_id" DROP DEFAULT;--> statement-breakpoint
-- Written by hand: posts saved before this migration name their account as text: 'local' (before
-- sign-in), an account's id, or a made-up name (old load test runs). 'local' was the one person using
-- Builtiz before sign-in, so those posts move to the oldest account. Any other name that is not an
-- account moves to one new account with no owner, so no one else's post can go out from a real account.
-- Nothing is deleted, but nothing moved here posts without a new approval: a moved post still waiting
-- for its time is canceled, so its draft is back in Drafts. Posted ones are kept as history. One whose
-- send had no answer (unconfirmed) stays as it is: the check settles it, and its draft stays hidden, so
-- the same words cannot be scheduled again while they may already be out.
UPDATE "posts" SET "status" = 'canceled'
WHERE "status" IN ('scheduled', 'failed')
	AND NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."id"::text = "posts"."account_id");--> statement-breakpoint
UPDATE "posts" SET "account_id" = (SELECT "id"::text FROM "accounts" ORDER BY "created_at", "id" LIMIT 1)
WHERE "account_id" = 'local' AND EXISTS (SELECT 1 FROM "accounts");--> statement-breakpoint
WITH made AS (
	INSERT INTO "accounts" ("id")
	SELECT gen_random_uuid()
	WHERE EXISTS (SELECT 1 FROM "posts" p WHERE NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."id"::text = p."account_id"))
	RETURNING "id"
)
UPDATE "posts" p SET "account_id" = (SELECT "id"::text FROM made)
WHERE NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."id"::text = p."account_id");--> statement-breakpoint
ALTER TABLE "posts" ALTER COLUMN "account_id" SET DATA TYPE uuid USING "account_id"::uuid;--> statement-breakpoint
ALTER TABLE "posts" ALTER COLUMN "publish_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "time_zone" text;--> statement-breakpoint
-- Written by hand: every post now comes from a draft. A post saved before this migration gets a
-- draft of its own holding its text, so the person can find it, and nothing is lost.
ALTER TABLE "posts" ADD COLUMN "draft_id" uuid;--> statement-breakpoint
UPDATE "posts" SET "draft_id" = gen_random_uuid();--> statement-breakpoint
INSERT INTO "drafts" ("id", "account_id", "created_at", "updated_at")
SELECT "draft_id", "account_id", "created_at", "created_at" FROM "posts";--> statement-breakpoint
INSERT INTO "draft_texts" ("draft_id", "network_family", "text")
SELECT "draft_id", 'short', left("text", 10000) FROM "posts";--> statement-breakpoint
ALTER TABLE "posts" ALTER COLUMN "draft_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "approved_at" timestamp (3) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "canceled_at" timestamp (3) with time zone;--> statement-breakpoint
-- The time a post was made, not now: Undo works only shortly after a person's own Move to drafts, never on these.
UPDATE "posts" SET "canceled_at" = "created_at" - interval '1 day' WHERE "status" = 'canceled';--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "posts_draft_live_idx" ON "posts" USING btree ("draft_id") WHERE "posts"."status" <> 'canceled';--> statement-breakpoint
CREATE INDEX "posts_account_publish_at_idx" ON "posts" USING btree ("account_id","publish_at","id");--> statement-breakpoint
CREATE INDEX "posts_account_status_idx" ON "posts" USING btree ("account_id","status");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_status_check" CHECK ("posts"."status" in ('scheduled', 'publishing', 'posted', 'failed', 'unconfirmed', 'canceled'));
