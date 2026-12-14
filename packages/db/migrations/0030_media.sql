CREATE TABLE "draft_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	CONSTRAINT "draft_media_draft_media_key" UNIQUE("draft_id","media_id"),
	CONSTRAINT "draft_media_description_length_check" CHECK (char_length("draft_media"."description") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "draft_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "draft_media_choices" (
	"draft_id" uuid NOT NULL,
	"network" text NOT NULL,
	"mode" text NOT NULL,
	CONSTRAINT "draft_media_choices_draft_id_network_pk" PRIMARY KEY("draft_id","network"),
	CONSTRAINT "draft_media_choices_network_check" CHECK ("draft_media_choices"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord')),
	CONSTRAINT "draft_media_choices_mode_check" CHECK ("draft_media_choices"."mode" in ('first', 'chosen', 'none'))
);
--> statement-breakpoint
ALTER TABLE "draft_media_choices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "draft_media_networks" (
	"draft_id" uuid NOT NULL,
	"network" text NOT NULL,
	"media_id" uuid NOT NULL,
	CONSTRAINT "draft_media_networks_draft_id_network_media_id_pk" PRIMARY KEY("draft_id","network","media_id"),
	CONSTRAINT "draft_media_networks_network_check" CHECK ("draft_media_networks"."network" in ('bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord'))
);
--> statement-breakpoint
ALTER TABLE "draft_media_networks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text DEFAULT 'image' NOT NULL,
	"content_type" text,
	"bytes" bigint,
	"width" integer,
	"height" integer,
	"etag" text,
	"storage_key" text,
	"received_at" timestamp (3) with time zone,
	"uploaded_at" timestamp (3) with time zone,
	"problem" text,
	"backed_up_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp (3) with time zone,
	CONSTRAINT "media_kind_check" CHECK ("media"."kind" in ('image', 'video'))
);
--> statement-breakpoint
ALTER TABLE "media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "post_media" (
	"post_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"network_media_id" text,
	"network_media_saved_at" timestamp (3) with time zone,
	CONSTRAINT "post_media_post_id_media_id_pk" PRIMARY KEY("post_id","media_id"),
	CONSTRAINT "post_media_description_length_check" CHECK (char_length("post_media"."description") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "post_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "storage_deletions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "storage_deletions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "found_absent_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "draft_media" ADD CONSTRAINT "draft_media_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_media" ADD CONSTRAINT "draft_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_media_choices" ADD CONSTRAINT "draft_media_choices_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_media_networks" ADD CONSTRAINT "draft_media_networks_draft_media_fk" FOREIGN KEY ("draft_id","media_id") REFERENCES "public"."draft_media"("draft_id","media_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_media_networks" ADD CONSTRAINT "draft_media_networks_choice_fk" FOREIGN KEY ("draft_id","network") REFERENCES "public"."draft_media_choices"("draft_id","network") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "draft_media_media_idx" ON "draft_media" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "media_account_idx" ON "media" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "media_open_idx" ON "media" USING btree ("created_at") WHERE "media"."uploaded_at" is null and "media"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "media_kept_idx" ON "media" USING btree ("uploaded_at") WHERE "media"."uploaded_at" is not null and "media"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "media_not_backed_up_idx" ON "media" USING btree ("uploaded_at","id") WHERE "media"."uploaded_at" is not null and "media"."deleted_at" is null and "media"."backed_up_at" is null;--> statement-breakpoint
CREATE INDEX "post_media_media_idx" ON "post_media" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "storage_deletions_to_remove_idx" ON "storage_deletions" USING btree ("created_at") WHERE "storage_deletions"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "storage_deletions_removed_idx" ON "storage_deletions" USING btree ("removed_at") WHERE "storage_deletions"."removed_at" is not null;