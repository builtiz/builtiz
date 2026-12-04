CREATE TABLE "undo_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"post_ids" uuid[] NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"used_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "undo_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_actions" DROP CONSTRAINT "assistant_actions_outcome_check";--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "assistant_id" uuid;--> statement-breakpoint
ALTER TABLE "undo_links" ADD CONSTRAINT "undo_links_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "undo_links" ADD CONSTRAINT "undo_links_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "undo_links_account_idx" ON "undo_links" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "undo_links_draft_id_idx" ON "undo_links" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "undo_links_expires_at_idx" ON "undo_links" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_assistant_id_idx" ON "posts" USING btree ("assistant_id") WHERE "posts"."assistant_id" is not null;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_outcome_check" CHECK ("assistant_actions"."outcome" in ('drafted', 'changed', 'scheduled', 'posting_soon', 'unscheduled', 'refused'));