-- An AI assistant signed in before every sign-in named the MCP server holds a refresh token with no resource. The
-- sign-in library renews it into a token with no audience, which the MCP server refuses, so the assistant renews
-- again and again for up to 30 days. End those tokens once: the assistant's next renewal is refused, and it signs in
-- again, which now names the MCP server. They are ended by their time, never marked revoked: the library reads a
-- revoked token sent again as a stolen one and deletes every token of that person and app, the good ones too.
UPDATE "auth_oauth_refresh_tokens" SET "expires_at" = now()
WHERE "resources" IS NULL AND "revoked_at" IS NULL AND ("expires_at" IS NULL OR "expires_at" > now());
