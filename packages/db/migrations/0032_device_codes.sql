CREATE TABLE "auth_device_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_code" text NOT NULL,
	"user_code" text NOT NULL,
	"user_id" uuid,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"status" text NOT NULL,
	"last_polled_at" timestamp (3) with time zone,
	"polling_interval_ms" integer,
	"client_id" text,
	"scopes" text,
	"oauth_client_id" text,
	"resources" text[]
);
--> statement-breakpoint
ALTER TABLE "auth_device_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_device_codes" ADD CONSTRAINT "auth_device_codes_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_device_codes" ADD CONSTRAINT "auth_device_codes_oauth_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("oauth_client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auth_device_codes_device_code_unique" ON "auth_device_codes" USING btree ("device_code");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_device_codes_user_code_unique" ON "auth_device_codes" USING btree ("user_code");--> statement-breakpoint
CREATE INDEX "auth_device_codes_expires_at_idx" ON "auth_device_codes" USING btree ("expires_at");