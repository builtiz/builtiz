-- The sample week behind the landing page's Calendar picture (apps/web/public/site/calendar-week*.webp).
-- The capture job runs it on its own database and retakes the responsive pictures (`pnpm --filter @builtiz/e2e captures`,
-- apps/e2e/tests/captures.capture.ts): the week of 6 Dec 2026 on desktop, tablet and phone at 2x, as on its Thursday at 9:30 AM;
-- each picture uses a separate app viewport. After a change to this file, retake them:
-- `pnpm check:captures` fails until the pictures and their .json are taken again from it.
-- It runs in one transaction and stops at the first error, so it is all there or not at all. By hand, on a demo
-- database only, never on the one tests use, after one account exists (set :acc to its id):
--   psql "$DEMO_DATABASE_URL" -v acc=<account id> -f scripts/site-demo-seed.sql
-- The sample product is Builtiz itself (Register 10 Dec, 11): every line is true of Builtiz, and each post is dated
-- after what it names went live. The social account here
-- has Builtiz's Bluesky name but holds no sign-in, so it cannot post.
-- Bluesky only: a picture on the site shows only networks open on the hosted copy (lib/site-claims.ts).

\set ON_ERROR_STOP on
begin;

update accounts set time_zone = 'America/Los_Angeles' where id = :'acc';
insert into social_accounts (id, account_id, network, network_account_id, handle, name) values
  ('11111111-1111-4111-8111-111111111111', :'acc', 'bluesky', 'did:plc:sampledemo1', 'builtiz.bsky.social', 'Builtiz');

-- `ord` keeps the order written here: the drafts' times below are made from it, and a table read without ORDER BY
-- has no order of its own.
create temp table seed (ord int generated always as identity, title text, body text, at timestamptz, status text, nets text);
insert into seed (title, body, at, status, nets) values
  ('Sunday notes', 'Sunday notes: how Builtiz counts a post the way each network does.', '2026-12-06 18:00-08', 'failed', 'b'),
  ('Bluesky count', 'Builtiz counts a Bluesky post the way Bluesky does, so what fits in Builtiz fits there.', '2026-12-07 09:00-08', 'posted', 'b'),
  ('Mastodon limits', 'Mastodon accounts don''t all have the same limit. Builtiz reads yours before it says a post is too long.', '2026-12-07 16:30-08', 'posted', 'b'),
  ('Assistant access', 'How to give your assistant access to drafts only.', '2026-12-08 10:00-08', 'posted', 'b'),
  ('Calendar', 'Every post is on a calendar. Drag a post to change its time.', '2026-12-08 15:00-08', 'posted', 'b'),
  ('Telegram and Discord', 'Builtiz now posts to Telegram channels and Discord channels.', '2026-12-09 09:05-08', 'posted', 'b'),
  ('Discord', 'Builtiz posts to the Discord channel you pick. Here is a post in #releases.', '2026-12-09 13:00-08', 'posted', 'b'),
  ('Free tool', 'Free tool: see how many characters a Mastodon post can have on your account.', '2026-12-10 09:00-08', 'posted', 'b'),
  ('Approvals', 'Review drafts from your AI assistant in Approvals.', '2026-12-10 17:30-08', 'scheduled', 'b'),
  ('Emoji count', 'On Telegram and Discord, Builtiz counts each emoji as 2. Here is why.', '2026-12-11 09:05-08', 'scheduled', 'b'),
  ('6 networks', 'How one release post goes to 6 networks from one draft.', '2026-12-11 14:00-08', 'scheduled', 'b'),
  ('Check a post', 'Did your post go live? Here’s how to check each account in Builtiz.', '2026-12-12 11:00-08', 'scheduled', 'b'),
  ('Week recap', 'This week in Builtiz: Telegram, Discord and a free Mastodon tool.', '2026-12-13 10:00-08', 'scheduled', 'b'),
  ('Which network next', 'Which network should Builtiz post to next? Reply here.', null, null, ''),
  ('Roadmap for January', 'What Builtiz gets next, in order.', null, null, '');

create temp table seed_account as select :'acc'::uuid as id;

do $$
declare
  r record;
  d uuid;
  acc uuid := (select id from seed_account);
  -- Each draft a minute older than the one before, so the drafts tray (newest first) always shows them in the same
  -- order: in one statement they would all share one time, and the tray would break the tie at random.
  n int := 0;
begin
  for r in select * from seed order by ord loop
    n := n + 1;
    insert into drafts (account_id, title, updated_at) values (acc, r.title, timestamptz '2026-12-06 08:00-08' - make_interval(mins => n)) returning id into d;
    insert into draft_texts (draft_id, text) values (d, r.body);
    if position('b' in r.nets) > 0 or r.title = 'Which network next' then
      insert into draft_social_accounts (draft_id, social_account_id) values (d, '11111111-1111-4111-8111-111111111111');
    end if;
    if position('b' in r.nets) > 0 then
      insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id, posted_at, problem)
        values (acc, d, r.body, 'bluesky', r.status, r.at, '11111111-1111-4111-8111-111111111111',
                case when r.status = 'posted' then r.at end, case when r.status = 'failed' then 'refused' end);
    end if;
  end loop;
end $$;

commit;
