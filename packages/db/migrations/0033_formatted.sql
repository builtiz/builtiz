ALTER TABLE "draft_texts" ADD COLUMN "formatted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "draft_versions" ADD COLUMN "formatted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "formatted" boolean DEFAULT false NOT NULL;