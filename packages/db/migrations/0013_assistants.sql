CREATE TABLE "assistant_social_accounts" (
	"assistant_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_social_accounts_assistant_id_social_account_id_pk" PRIMARY KEY("assistant_id","social_account_id")
);
--> statement-breakpoint
ALTER TABLE "assistant_social_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"client_address" text NOT NULL,
	"can_post" boolean NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp (3) with time zone,
	"disconnected_at" timestamp (3) with time zone,
	CONSTRAINT "assistants_name_check" CHECK (char_length("assistants"."name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "assistants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_token_id" uuid,
	"expires_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now(),
	"revoked_at" timestamp (3) with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "auth_oauth_access_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_client_assertions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_client_assertions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_client_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"resource_address" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp (3) with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_client_resources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_hash" text,
	"discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[],
	"user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now(),
	"updated_at" timestamp (3) with time zone DEFAULT now(),
	"name" text,
	"home_address" text,
	"icon_address" text,
	"contacts" text[],
	"terms_address" text,
	"privacy_address" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_addresses" text[] NOT NULL,
	"sign_out_redirect_addresses" text[],
	"backchannel_sign_out_address" text,
	"backchannel_sign_out_session_required" boolean,
	"token_auth_method" text,
	"application_type" text,
	"public_keys" text,
	"public_keys_address" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean,
	"reference_id" text,
	"metadata" jsonb,
	CONSTRAINT "auth_oauth_clients_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now(),
	"updated_at" timestamp (3) with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid NOT NULL,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now(),
	"revoked_at" timestamp (3) with time zone,
	"rotated_at" timestamp (3) with time zone,
	"rotation_replay_answer" text,
	"rotation_replay_expires_at" timestamp (3) with time zone,
	"signed_in_at" timestamp (3) with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "auth_oauth_refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_oauth_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"name" text NOT NULL,
	"access_token_seconds" integer,
	"refresh_token_seconds" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean,
	"disabled" boolean,
	"created_at" timestamp (3) with time zone DEFAULT now(),
	"updated_at" timestamp (3) with time zone DEFAULT now(),
	"policy_version" integer,
	"metadata" jsonb,
	CONSTRAINT "auth_oauth_resources_address_unique" UNIQUE("address")
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_resources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "auth_signing_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_key" text NOT NULL,
	"private_key_encrypted" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone,
	"algorithm" text,
	"curve" text
);
--> statement-breakpoint
ALTER TABLE "auth_signing_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_social_accounts" ADD CONSTRAINT "assistant_social_accounts_assistant_id_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_social_accounts" ADD CONSTRAINT "assistant_social_accounts_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistants" ADD CONSTRAINT "assistants_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistants" ADD CONSTRAINT "assistants_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistants" ADD CONSTRAINT "assistants_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_refresh_token_id_auth_oauth_refresh_tokens_id_fk" FOREIGN KEY ("refresh_token_id") REFERENCES "public"."auth_oauth_refresh_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_client_resources" ADD CONSTRAINT "auth_oauth_client_resources_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_client_resources" ADD CONSTRAINT "auth_oauth_client_resources_resource_address_auth_oauth_resources_address_fk" FOREIGN KEY ("resource_address") REFERENCES "public"."auth_oauth_resources"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_clients" ADD CONSTRAINT "auth_oauth_clients_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_consents" ADD CONSTRAINT "auth_oauth_consents_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_consents" ADD CONSTRAINT "auth_oauth_consents_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_social_accounts_social_account_idx" ON "assistant_social_accounts" USING btree ("social_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assistants_live_idx" ON "assistants" USING btree ("account_id","client_id") WHERE "assistants"."disconnected_at" is null;--> statement-breakpoint
CREATE INDEX "assistants_account_idx" ON "assistants" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "assistants_client_id_idx" ON "assistants" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "assistants_user_id_idx" ON "assistants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_client_id_idx" ON "auth_oauth_access_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_session_id_idx" ON "auth_oauth_access_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_user_id_idx" ON "auth_oauth_access_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_authorization_code_id_idx" ON "auth_oauth_access_tokens" USING btree ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_refresh_token_id_idx" ON "auth_oauth_access_tokens" USING btree ("refresh_token_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_expires_at_idx" ON "auth_oauth_access_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "auth_oauth_client_resources_client_id_idx" ON "auth_oauth_client_resources" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_client_resources_resource_address_idx" ON "auth_oauth_client_resources" USING btree ("resource_address");--> statement-breakpoint
CREATE INDEX "auth_oauth_clients_user_id_idx" ON "auth_oauth_clients" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_clients_created_at_idx" ON "auth_oauth_clients" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "auth_oauth_consents_client_id_idx" ON "auth_oauth_consents" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_consents_user_id_idx" ON "auth_oauth_consents" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_client_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_session_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_user_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_authorization_code_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_expires_at_idx" ON "auth_oauth_refresh_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_revoked_at_idx" ON "auth_oauth_refresh_tokens" USING btree ("revoked_at");