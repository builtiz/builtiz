CREATE TYPE "public"."post_status" AS ENUM('scheduled', 'publishing', 'posted', 'failed');--> statement-breakpoint
CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text" text NOT NULL,
	"network" text DEFAULT 'fake' NOT NULL,
	"status" "post_status" DEFAULT 'scheduled' NOT NULL,
	"publish_at" timestamp with time zone NOT NULL,
	"posted_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
