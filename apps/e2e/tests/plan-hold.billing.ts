import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

/** The run's own database, as scripts/run.mjs names it: never any other (the test adds and removes rows). */
function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const PLACE = '44444444-4444-4444-8444-444444444444';
const WORDS = 'The post the plan holds, and then covers again.';

/**
 * Plans on, the first account on Free (scripts/run.mjs starts the API so): Free covers 15 posts a month on networks
 * other than X. The path a person meets when a month fills while their post is away: Undo puts the post back, the
 * plan no longer covers it, the screen says so, and a time in the next month schedules it.
 */
test.describe('a post put back into a month the plan no longer covers', () => {
  let account = '';
  let draft = '';

  /** One more post that went out this month on the account. */
  const went = (n: number) => {
    const own = sql(`insert into drafts (account_id, title) values ('${account}', 'Went ${n}') returning id`).split('\n')[0]!;
    sql(`insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id) values ('${account}', '${own}', 'Went out ${n}.', 'bluesky', 'posted', now(), '${PLACE}')`);
  };
  const post = () => sql(`select status || ' ' || coalesce(problem, '-') from posts where text = '${WORDS}' and status <> 'canceled'`);

  test.beforeAll(() => {
    account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${PLACE}', '${account}', 'bluesky', 'did:plc:planhold1', 'plan.bsky.social', 'Plan')`);
    // 14 posts went out in the account's month, and this one is its 15th: covered.
    for (let n = 1; n <= 14; n += 1) went(n);
    draft = sql(`insert into drafts (account_id, title) values ('${account}', 'Held by the plan') returning id`).split('\n')[0]!;
    sql(`insert into draft_texts (draft_id, text) values ('${draft}', '${WORDS}')`);
    sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${PLACE}')`);
    sql(`insert into posts (account_id, draft_id, text, network, status, publish_at, social_account_id) values ('${account}', '${draft}', '${WORDS}', 'bluesky', 'scheduled', now() + interval '3 days', '${PLACE}')`);
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${PLACE}'`);
    sql(`delete from drafts where account_id = '${account}' and (title like 'Went %' or title = 'Held by the plan')`);
    sql(`delete from social_accounts where id = '${PLACE}'`);
  });

  const messages = (page: Page) => page.getByRole('region', { name: 'Messages' });
  /** Change time from the post's own row in the Scheduled list, to 10:00 on `date`. */
  const changeTime = async (page: Page, date: string, note?: string) => {
    const more = page.getByRole('button', { name: /^More for Held by the plan/ });
    // The Scheduled list, opened from the post as a person does, unless it is still open.
    if (!(await more.isVisible())) await page.getByRole('region', { name: 'Open draft' }).getByRole('button', { name: /^(Scheduled|Drafts|Posted)/ }).first().click();
    await more.click();
    await page.getByRole('menuitem', { name: 'Change time' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change time' });
    if (note) await expect(sheet.getByText(note, { exact: false })).toBeVisible();
    await sheet.getByLabel('Date').fill(date);
    await sheet.getByLabel('Time').fill('10:00');
    await sheet.getByRole('button', { name: /^Change to / }).click();
    await expect(sheet).toHaveCount(0);
  };

  test('Undo into a month that filled: on hold with the reason, then a time in the next month schedules it', async ({ page }) => {
    // The account's month runs from the moment it was made; two days past its end is plainly the next one.
    const nextMonth = sql(`select to_char(created_at + interval '1 month' + interval '2 days', 'YYYY-MM-DD') from accounts where id = '${account}'`);
    await page.goto(`/drafts/${draft}`);

    // The person moves the post to next month. It is scheduled there, with Undo.
    await changeTime(page, nextMonth);
    await expect(messages(page).getByText(/^Scheduled for .* on Bluesky\.$/)).toBeVisible();
    expect(post()).toBe('scheduled -');

    // Meanwhile one more post went out: the month it left is full.
    went(15);

    // Undo puts it back at its old time. The plan does not cover it there now, and the message says the time and the hold, not "Scheduled".
    await messages(page).getByRole('button', { name: 'Undo' }).click();
    await expect(messages(page).getByText(/^Moved to .+, and on hold\. Your plan does not cover this Bluesky post in the month ending /)).toBeVisible();
    await expect(messages(page).getByText(/^Scheduled for /)).toHaveCount(0);
    expect(post()).toBe('on_hold needs_plan');
    await expect(page.getByText('Not covered by your plan')).toBeVisible();

    // Change time says where the plan's cover begins again; a time after it schedules the post.
    await changeTime(page, nextMonth, 'Your plan does not cover more posts in the month ending');
    await expect(messages(page).getByText(/^Scheduled for .* on Bluesky\.$/)).toBeVisible();
    await expect(messages(page).getByText('on hold. Your plan does not cover', { exact: false })).toHaveCount(0);
    expect(post()).toBe('scheduled -');
    // A job to post it waits at its new time (an older job for a time it left finds the post moved and does nothing).
    expect(Number(sql(`select count(*) from pgboss.job j join posts p on p.id::text = j.data->>'postId' where j.name = 'publish-post' and p.text = '${WORDS}' and j.state = 'created' and j.start_after > now() + interval '20 days'`))).toBeGreaterThan(0);
    await expect(page.getByText('Not covered by your plan')).toHaveCount(0);
  });
});
