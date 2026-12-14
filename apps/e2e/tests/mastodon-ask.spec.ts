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

/** A Mastodon account on a server that cannot be reached: every read of it fails. */
const PLACE = '22222222-2222-4222-8222-444444444444';
const COULD_NOT_CHECK = "Builtiz couldn't check whether the post that failed is on Mastodon.";
const WHERE_TO_ANSWER = 'That post now waits for you under Scheduled. Look for it on Mastodon, then press "It\'s on Mastodon" or "It\'s not there".';

test.describe('a Mastodon post that failed as not found, when Mastodon cannot be read (Register 13 Dec, 42)', () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${PLACE}', '${account}', 'mastodon', 'https://unreachable.invalid#1', 'ada@unreachable.invalid', 'Ada')`);
    for (const title of ['Ask at post now', 'Ask at move to drafts']) {
      const draft = sql(`insert into drafts (account_id, title) values ('${account}', '${title}') returning id`).split('\n')[0]!;
      sql(`insert into draft_texts (draft_id, text) values ('${draft}', '${title}')`);
      sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${PLACE}')`);
      // With a key, as every post that was sent has: a post with none was never sent, and is not read.
      sql(`insert into posts (account_id, draft_id, text, network, status, problem, publish_at, social_account_id, post_key) values ('${account}', '${draft}', '${title}', 'mastodon', 'failed', 'not_found_after_check', now() - interval '2 hours', '${PLACE}', gen_random_uuid()::text)`);
    }
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${PLACE}'`);
    sql(`delete from drafts where id in (select draft_id from draft_social_accounts where social_account_id = '${PLACE}')`);
    sql(`delete from social_accounts where id = '${PLACE}'`);
  });

  const open = async (page: Page, title: string) => {
    await page.goto(`/drafts/${sql(`select draft_id from posts where text = '${title}'`)}`);
    await expect(page.getByText('Builtiz checked, and Mastodon does not have this post.', { exact: false })).toBeVisible();
  };
  const posts = (title: string) => sql(`select status || ' ' || coalesce(problem, '-') from posts where text = '${title}' order by created_at`);
  /** The row asks the person, with its two buttons, and no longer says the post failed. No reload: the screen read again by itself. */
  const asksThePerson = async (page: Page) => {
    await expect(page.getByText("We don't know if this was posted on Mastodon. Check your profile there.")).toBeVisible();
    await expect(page.getByRole('button', { name: /It's on Mastodon/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /It's not there/ })).toBeVisible();
    await expect(page.getByText('Builtiz checked, and Mastodon does not have this post.', { exact: false })).toHaveCount(0);
  };

  test('Post now is refused in a sentence, nothing new is made, and the row then asks whether it is there; "It\'s not there" lets it go ahead', async ({ page }) => {
    await open(page, 'Ask at post now');
    await page.getByRole('button', { name: 'Post now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Post now on Mastodon/ }).click();
    await expect(page.getByText(`${COULD_NOT_CHECK} Nothing was posted. ${WHERE_TO_ANSWER}`)).toBeVisible();
    expect(posts('Ask at post now')).toBe('unconfirmed unclear');
    await asksThePerson(page);
    // The person looked, and it is not there: the old post is Failed for good, and a new press makes no read.
    await page.getByRole('button', { name: /It's not there/ }).click();
    await expect.poll(() => posts('Ask at post now')).toBe('failed not_on_network');
  });

  test('Move to drafts is refused in a sentence, the post stays, and the row then asks whether it is there; "It\'s on Mastodon" marks it Posted', async ({ page }) => {
    await open(page, 'Ask at move to drafts');
    await page.getByRole('button', { name: 'More for this post' }).click();
    await page.getByRole('menuitem', { name: 'Move to drafts' }).click();
    await expect(page.getByRole('region', { name: 'Messages' }).getByText(`${COULD_NOT_CHECK} Nothing was moved to drafts. ${WHERE_TO_ANSWER}`)).toBeVisible();
    expect(posts('Ask at move to drafts')).toBe('unconfirmed unclear');
    await asksThePerson(page);
    // Under Scheduled, where the sentence sends the person, the post is marked as needing them.
    await page.goto('/?view=scheduled');
    await expect(page.getByText('Needs you').first()).toBeVisible();
    await page.goto(`/drafts/${sql(`select draft_id from posts where text = 'Ask at move to drafts'`)}`);
    await page.getByRole('button', { name: /It's on Mastodon/ }).click();
    await expect.poll(() => posts('Ask at move to drafts')).toBe('posted -');
  });
});
