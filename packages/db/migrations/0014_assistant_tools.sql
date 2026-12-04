CREATE TABLE "assistant_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"assistant_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"request_hash" text NOT NULL,
	"draft_id" uuid,
	"post_id" uuid,
	"outcome" text NOT NULL,
	"answer" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_actions_outcome_check" CHECK ("assistant_actions"."outcome" in ('drafted', 'changed', 'scheduled', 'posting_soon', 'refused'))
);
--> statement-breakpoint
ALTER TABLE "assistant_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "assistant_id" uuid;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "proposed_publish_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_actions_repeat_idx" ON "assistant_actions" USING btree ("assistant_id","request_hash","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "assistant_actions_account_idx" ON "assistant_actions" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_actions_draft_id_idx" ON "assistant_actions" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "assistant_actions_post_id_idx" ON "assistant_actions" USING btree ("post_id");--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drafts_account_assistant_idx" ON "drafts" USING btree ("account_id","created_at","id") WHERE "drafts"."assistant_id" is not null and "drafts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "drafts_assistant_id_idx" ON "drafts" USING btree ("assistant_id");