-- The sample draft behind the assistant pages' picture (Approvals with a draft "From {assistant}",
-- apps/web/site-pictures/assistants/approvals-*.webp). The capture job runs it on its own database after one account exists
-- (`pnpm --filter @builtiz/e2e captures`, apps/e2e/tests/captures.capture.ts), then renames the assistant for each
-- picture. By hand, on a demo database only, never on the one tests use (set :acc to the account's id):
--   psql "$DEMO_DATABASE_URL" -v acc=<account id> -f scripts/site-assistant-seed.sql
-- The sample assistant's sign-in app names a reserved address (.example) and can never sign in: it has no return
-- address anyone can reach. The sample product is Builtiz itself (Register 10 Dec, 11). One transaction, stopped at
-- the first error.
\set ON_ERROR_STOP on
begin;

insert into auth_oauth_clients (id, client_id, name, redirect_addresses, token_auth_method, grant_types, response_types)
values ('22222222-2222-4222-8222-222222222222', 'sample-assistant.example', 'Sample assistant',
        array['https://sample-assistant.example/callback'], 'none', array['authorization_code'], array['code']);

insert into assistants (id, account_id, user_id, client_id, name, client_address, can_post)
select '33333333-3333-4333-8333-333333333333', :'acc', u.id, 'sample-assistant.example', 'Claude', 'sample-assistant.example', true
from auth_users u order by u.created_at limit 1;

with d as (
  insert into drafts (account_id, title, assistant_id, proposed_publish_at, created_at, updated_at)
  values (:'acc', 'Community publishing update', '33333333-3333-4333-8333-333333333333', timestamptz '2026-12-11 09:05-08',
          timestamptz '2026-12-10 09:00-08', timestamptz '2026-12-10 09:10-08')
  returning id
)
insert into draft_texts (draft_id, text)
select id, 'Builtiz now posts to Telegram channels and Discord channels. Write a post once, and see how it looks on each network.' from d;

-- Set to post on the sample week's Bluesky account (scripts/site-demo-seed.sql), when it is there.
insert into draft_social_accounts (draft_id, social_account_id)
select dr.id, sa.id from drafts dr join social_accounts sa on sa.id = '11111111-1111-4111-8111-111111111111'
where dr.assistant_id = '33333333-3333-4333-8333-333333333333';

commit;
