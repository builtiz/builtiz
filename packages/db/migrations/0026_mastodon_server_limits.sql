CREATE TABLE "mastodon_server_limits" (
	"server" text PRIMARY KEY NOT NULL,
	"max_characters" integer,
	"read_at" timestamp (3) with time zone,
	"tried_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "mastodon_server_limits_max_characters_check" CHECK ("mastodon_server_limits"."max_characters" > 0),
	CONSTRAINT "mastodon_server_limits_read_check" CHECK (("mastodon_server_limits"."max_characters" is null) = ("mastodon_server_limits"."read_at" is null))
);
--> statement-breakpoint
ALTER TABLE "mastodon_server_limits" ENABLE ROW LEVEL SECURITY;