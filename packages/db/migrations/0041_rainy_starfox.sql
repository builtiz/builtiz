CREATE TABLE "post_engagement_observations" (
	"account_id" uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"hour" timestamp (3) with time zone NOT NULL,
	"observed_at" timestamp (3) with time zone NOT NULL,
	"network" text NOT NULL,
	"counts" jsonb NOT NULL,
	CONSTRAINT "post_engagement_observations_post_id_account_id_hour_pk" PRIMARY KEY("post_id","account_id","hour"),
	CONSTRAINT "post_engagement_observations_network_check" CHECK ("post_engagement_observations"."network" in ('bluesky', 'mastodon'))
);
--> statement-breakpoint
ALTER TABLE "post_engagement_observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "post_engagement_observations" ADD CONSTRAINT "post_engagement_observations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_engagement_observations" ADD CONSTRAINT "post_engagement_observations_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_engagement_observations_account_idx" ON "post_engagement_observations" USING btree ("account_id");