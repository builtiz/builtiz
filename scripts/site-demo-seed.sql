-- The sample week behind the landing page's Calendar picture (apps/web/public/site/calendar-week*.webp).
-- Run on a demo database only, never on the one tests use, after one account exists (set :acc to its id):
--   psql "$DEMO_DATABASE_URL" -v acc=<account id> -f scripts/site-demo-seed.sql
-- Then sign in on the app as that account, open /calendar?view=week on the week of 22 Nov 2026 at 1280 x 720, and
-- take the window at 2x (the Next.js badge hidden). The desktop picture is the whole window; the phone picture is
-- Wednesday to Saturday, cut from the same capture (x 1146, y 290, 940 x 700 at 2x). Both are WebP at quality 80.
-- Paperkite is a sample product at a reserved address (.example); the social accounts here cannot post.

update accounts set time_zone = 'America/Los_Angeles' where id = :'acc';
insert into social_accounts (id, account_id, network, network_account_id, handle, name) values
  ('11111111-1111-4111-8111-111111111111', :'acc', 'bluesky', 'did:plc:sampledemo1', 'paperkite.example', 'Paperkite'),
  ('22222222-2222-4222-8222-222222222222', :'acc', 'linkedin', 'urn:li:person:sampledemo', 'Paperkite', 'Paperkite');

create temp table seed (title text, body text, at timestamptz, status text, nets text);
insert into seed values
  ('Sunday notes', 'Sunday notes: what I learned shipping a PDF export.', '2026-11-22 18:00-08', 'posted', 'b'),
  ('Board export', 'Board export to PDF is in beta. Every layer is kept. Tell me what breaks.', '2026-11-23 09:00-08', 'posted', 'bl'),
  ('Changelog 2.3.1', 'Fixed: the canvas no longer jumps when you zoom with a trackpad.', '2026-11-23 16:30-08', 'posted', 'b'),
  ('Office hours', 'Open office hours on Thursday. Bring a board that feels slow and we look at it together.', '2026-11-24 10:00-08', 'posted', 'bl'),
  ('Why I cut sync', 'Why I took live sync out of Paperkite for now, and what comes instead.', '2026-11-24 15:00-08', 'failed', 'b'),
  ('Dark mode preview', 'Dark mode is almost done. Here is the canvas at night.', '2026-11-25 09:05-08', 'posted', 'bl'),
  ('User story', 'How a teacher plans a whole term on one Paperkite board.', '2026-11-25 13:00-08', 'posted', 'l'),
  ('Paperkite 2.4', 'Paperkite 2.4 is out. You can now export any board as a PDF with every layer kept.', '2026-11-26 09:00-08', 'posted', 'bl'),
  ('Thank you', 'Thank you to everyone who sent me broken files to test with.', '2026-11-26 17:30-08', 'scheduled', 'b'),
  ('Speed notes', 'Big boards open twice as fast. Notes on what changed.', '2026-11-27 09:05-08', 'scheduled', 'bl'),
  ('Templates', 'Three new board templates: a roadmap, a lesson plan and a mood board.', '2026-11-27 14:00-08', 'scheduled', 'l'),
  ('Weekend build', 'Building the share link this weekend. Ask me anything about it.', '2026-11-28 11:00-08', 'scheduled', 'b'),
  ('Week recap', 'This week in Paperkite: 2.4, dark mode, and faster boards.', '2026-11-29 10:00-08', 'scheduled', 'bl'),
  ('Share links', 'Share links are coming. Send a board to anyone, no account needed.', null, null, ''),
  ('Roadmap for December', 'What I am building in December, in order.', null, null, '');

create temp table seed_account as select :'acc'::uuid as id;

do $$
declare
  r record;
  d uuid;
  acc uuid := (select id from seed_account);
begin
  for r in select * from seed loop
    insert into drafts (account_id, title) values (acc, r.title) returning id into d;
    insert into draft_texts (draft_id, text) values (d, r.body);
    if position('b' in r.nets) > 0 then
      insert into draft_social_accounts (draft_id, social_account_id) values (d, '11111111-1111-4111-8111-111111111111');
      insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id, posted_at, problem)
        values (acc, d, r.body, 'bluesky', r.status, r.at, '11111111-1111-4111-8111-111111111111',
                case when r.status = 'posted' then r.at end, case when r.status = 'failed' then 'refused' end);
    end if;
    if position('l' in r.nets) > 0 then
      insert into draft_social_accounts (draft_id, social_account_id) values (d, '22222222-2222-4222-8222-222222222222');
      insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id, posted_at)
        values (acc, d, r.body, 'linkedin', r.status, r.at, '22222222-2222-4222-8222-222222222222', case when r.status = 'posted' then r.at end);
    end if;
  end loop;
end $$;
