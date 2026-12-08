-- The sample week behind the landing page's Calendar picture (apps/web/public/site/calendar-week*.webp).
-- The capture job runs it on its own database and retakes both pictures (`pnpm --filter @builtiz/e2e captures`,
-- apps/e2e/tests/captures.capture.ts): the week of 22 Nov 2026 at 1280 x 720 at 2x, as on its Thursday at 9:30 AM;
-- the phone picture is Wednesday to Saturday, cut from the same window. After a change to this file, retake them:
-- `pnpm check:captures` fails until the pictures and their .json are taken again from it.
-- It runs in one transaction and stops at the first error, so it is all there or not at all. By hand, on a demo
-- database only, never on the one tests use, after one account exists (set :acc to its id):
--   psql "$DEMO_DATABASE_URL" -v acc=<account id> -f scripts/site-demo-seed.sql
-- Paperkite is a sample product at a reserved address (.example); the social account here cannot post.
-- Bluesky only: a picture on the site shows only networks open on the hosted copy (lib/site-claims.ts).

\set ON_ERROR_STOP on
begin;

update accounts set time_zone = 'America/Los_Angeles' where id = :'acc';
insert into social_accounts (id, account_id, network, network_account_id, handle, name) values
  ('11111111-1111-4111-8111-111111111111', :'acc', 'bluesky', 'did:plc:sampledemo1', 'paperkite.example', 'Paperkite');

-- `ord` keeps the order written here: the drafts' times below are made from it, and a table read without ORDER BY
-- has no order of its own.
create temp table seed (ord int generated always as identity, title text, body text, at timestamptz, status text, nets text);
insert into seed (title, body, at, status, nets) values
  ('Sunday notes', 'Sunday notes: what I learned shipping a PDF export.', '2026-11-22 18:00-08', 'posted', 'b'),
  ('Board export', 'Board export to PDF is in beta. Every layer is kept. Tell me what breaks.', '2026-11-23 09:00-08', 'posted', 'b'),
  ('Changelog 2.3.1', 'Fixed: the canvas no longer jumps when you zoom with a trackpad.', '2026-11-23 16:30-08', 'posted', 'b'),
  ('Office hours', 'Open office hours on Thursday. Bring a board that feels slow and we look at it together.', '2026-11-24 10:00-08', 'posted', 'b'),
  ('Why I cut sync', 'Why I took live sync out of Paperkite for now, and what comes instead.', '2026-11-24 15:00-08', 'failed', 'b'),
  ('Dark mode preview', 'Dark mode is almost done. Here is the canvas at night.', '2026-11-25 09:05-08', 'posted', 'b'),
  ('User story', 'How a teacher plans a whole term on one Paperkite board.', '2026-11-25 13:00-08', 'posted', 'b'),
  ('Paperkite 2.4', 'Paperkite 2.4 is out. You can now export any board as a PDF with every layer kept.', '2026-11-26 09:00-08', 'posted', 'b'),
  ('Thank you', 'Thank you to everyone who sent me broken files to test with.', '2026-11-26 17:30-08', 'scheduled', 'b'),
  ('Speed notes', 'Big boards open twice as fast. Notes on what changed.', '2026-11-27 09:05-08', 'scheduled', 'b'),
  ('Templates', 'Three new board templates: a roadmap, a lesson plan and a mood board.', '2026-11-27 14:00-08', 'scheduled', 'b'),
  ('Weekend build', 'Building the share link this weekend. Ask me anything about it.', '2026-11-28 11:00-08', 'scheduled', 'b'),
  ('Week recap', 'This week in Paperkite: 2.4, dark mode, and faster boards.', '2026-11-29 10:00-08', 'scheduled', 'b'),
  ('Share links', 'Share links are coming. Send a board to anyone, no account needed.', null, null, ''),
  ('Roadmap for December', 'What I am building in December, in order.', null, null, '');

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
    insert into drafts (account_id, title, updated_at) values (acc, r.title, timestamptz '2026-11-22 08:00-08' - make_interval(mins => n)) returning id into d;
    insert into draft_texts (draft_id, text) values (d, r.body);
    if position('b' in r.nets) > 0 then
      insert into draft_social_accounts (draft_id, social_account_id) values (d, '11111111-1111-4111-8111-111111111111');
      insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id, posted_at, problem)
        values (acc, d, r.body, 'bluesky', r.status, r.at, '11111111-1111-4111-8111-111111111111',
                case when r.status = 'posted' then r.at end, case when r.status = 'failed' then 'refused' end);
    end if;
  end loop;
end $$;

commit;
