ALTER TABLE "media" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "upload_id" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "convert_started_at" timestamp (3) with time zone;--> statement-breakpoint
CREATE INDEX "media_open_parts_idx" ON "media" USING btree ("id") WHERE "media"."upload_id" is not null;