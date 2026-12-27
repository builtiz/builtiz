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

const PLACE = '22222222-2222-4222-8222-222222222222';
/** A second account, whose sign-in has ended. */
const ENDED = '22222222-2222-4222-8222-333333333333';

test.describe('a post Builtiz paused after it went back to a copy of its data', () => {
  // A pause is releasable only when its mark matches a verified settlement. Never replace another run's records.
  const receipt = 'restore-settle:v2:2026-12-01T00:00:00.000Z';
  let settledAt = '';
  test.beforeAll(() => {
    settledAt = sql(`insert into job_runs (name, period_seconds) values ('restore-settle', 0), ('${receipt}', 0) returning last_run_at`).split('\n')[0]!;
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${PLACE}', '${account}', 'bluesky', 'did:plc:restoredpost1', 'paused.bsky.social', 'Paused')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name, status) values ('${ENDED}', '${account}', 'bluesky', 'did:plc:restoredpost2', 'ended.bsky.social', 'Ended', 'needs_reconnecting')`);
    for (const [title, hours, place] of [
      ['Ahead', 3, PLACE], ['Passed', -2, PLACE], ['Turning', 4, PLACE], ['Waiting', 5, ENDED], ['Future', 6, PLACE],
      // Both autosave cases must stay editable after their original time moves forward a day.
      ['Later', -48, PLACE], ['Instant', -49, PLACE],
    ] as const) {
      const draft = sql(`insert into drafts (account_id, title) values ('${account}', '${title}') returning id`).split('\n')[0]!;
      sql(`insert into draft_texts (draft_id, text) values ('${draft}', 'A post that was ${title.toLowerCase()} when the copy came back.')`);
      sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}')`);
      sql(`insert into posts (account_id, draft_id, text, network, status, problem, publish_at, social_account_id, restored_at) values ('${account}', '${draft}', 'A post that was ${title.toLowerCase()} when the copy came back.', 'bluesky', 'on_hold', 'posting_paused', now() + interval '${hours} hours', '${place}', '${settledAt}')`);
    }
  });
  test.afterAll(() => {
    if (!settledAt) return;
    sql(`delete from job_runs where name in ('restore-settle', '${receipt}') and last_run_at = '${settledAt}'`);
    sql(`delete from pgboss.job where name = 'publish-post' and data->>'postId' in
      (select id::text from posts where social_account_id in ('${PLACE}', '${ENDED}'))`);
    sql(`delete from posts where social_account_id in ('${PLACE}', '${ENDED}')`);
    sql(`delete from drafts where id in (select draft_id from draft_social_accounts where social_account_id in ('${PLACE}', '${ENDED}'))`);
    sql(`delete from social_accounts where id in ('${PLACE}', '${ENDED}')`);
  });

  // By its address, as a link from the list or the email's list opens it.
  const open = async (page: Page, title: string) => {
    const draft = sql(`select draft_id from posts where text like '%was ${title.toLowerCase()} when%'`);
    await page.goto(`/drafts/${draft}`);
    await expect(page.getByText('Needs you')).toBeVisible();
    await expect(page.getByText('Builtiz paused posting after it went back to a copy of its data', { exact: false })).toBeVisible();
  };
  const post = (title: string) => sql(`select status || ' ' || coalesce(problem, '-') from posts where text like '%was ${title.toLowerCase()} when%'`);

  test('a future restore pause shows a read-only title and the original words', async ({ page }) => {
    await open(page, 'Future');
    const pane = page.getByRole('region', { name: 'Open draft' });
    const title = pane.getByRole('textbox', { name: 'Title', exact: true });
    await expect(title).toHaveValue('Future');
    await expect(title).toHaveJSProperty('readOnly', true);
    // Preview and account versions repeat the words in the aside. Verify the read-only editor itself.
    const words = pane.getByText('A post that was future when the copy came back.', { exact: true });
    await expect(words.and(pane.locator('p:not(aside p)'))).toBeVisible();
    await expect(pane.locator('textarea, [contenteditable="true"]')).toHaveCount(0);
    await expect(pane.getByRole('button', { name: /Post as planned/ })).toBeVisible();
    await expect(pane.getByRole('button', { name: /Try again/ })).toHaveCount(0);
    expect(post('Future')).toBe('on_hold posting_paused');
  });

  for (const action of ['Schedule', 'Post now'] as const) {
    test(`${action} cannot adopt a different restore review from an autosave behind confirmation`, async ({ page }) => {
      const title = action === 'Schedule' ? 'Later' : 'Instant';
      const draft = sql(`select draft_id from posts where social_account_id = '${PLACE}' and text like '%was ${title.toLowerCase()} when%'`);
      const path = `/api/drafts/${draft}`;
      const jobs = () => sql(`select count(*) from pgboss.job j join posts p on p.id::text = j.data->>'postId' where j.name = 'publish-post' and p.draft_id = '${draft}'`);
      const initial = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'GET');
      await open(page, title);
      const titleField = page.getByRole('textbox', { name: 'Title', exact: true });
      await expect(titleField).toBeEditable();
      await expect(page.getByRole('button', { name: /Post as planned/ })).toHaveCount(0);
      const before = await (await initial).json();
      expect(before.posts[0].restoreReview).toMatch(/^[a-f0-9]{64}$/);
      const sent: unknown[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith(`${path}/schedule`) && r.method() === 'POST') sent.push(r.postDataJSON());
      });

      // Delay the real save until the person has reviewed the first pause and opened confirmation.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      await page.route(`**${path}`, async (route) => {
        if (route.request().method() === 'PATCH') await gate;
        await route.continue();
      });
      const saving = page.waitForRequest((r) => r.url().endsWith(path) && r.method() === 'PATCH');
      const saved = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'PATCH');
      const button = page.getByRole('button', { name: action === 'Schedule' ? /^Schedule on Bluesky/ : /^Post now$/ });
      const confirm = page.getByRole('dialog').locator('[data-check-go]');
      try {
        await titleField.fill(`${title} edited`);
        await button.click();
        await expect(confirm).toBeVisible();
        await saving;
        sql(`update posts set publish_at = publish_at + interval '1 day' where draft_id = '${draft}' and social_account_id = '${PLACE}'`);
      } finally {
        release();
      }
      const after = await (await saved).json();
      expect(after.revision).toBe(before.revision + 1);
      expect(after.posts[0].restoreReview).toMatch(/^[a-f0-9]{64}$/);
      expect(after.posts[0].restoreReview).not.toBe(before.posts[0].restoreReview);
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await confirm.click();
      await expect(page.getByText(/A post paused after recovery needs your review/)).toBeVisible();
      await expect(titleField).toBeEditable();
      expect(sent).toEqual([]);
      expect(post(title)).toBe('on_hold posting_paused');
      expect(jobs()).toBe('0');

      // A deliberate second review uses the new pause and the newly saved revision.
      await button.click();
      const scheduled = page.waitForResponse((r) => r.url().endsWith(`${path}/schedule`));
      try {
        await confirm.click();
        expect((await scheduled).status()).toBe(201);
        expect(sent).toEqual([expect.objectContaining({
          revision: after.revision, restoreReviews: [after.posts[0].restoreReview], socialAccountIds: [PLACE],
          ...(action === 'Post now' ? { now: true } : { publishAt: expect.any(String) }),
        })]);
        expect(jobs()).toBe('1');
      } finally {
        // Post now has a short undo window. Remove this fixture's job and replacement before the next test.
        sql(`begin;
          delete from pgboss.job where name = 'publish-post' and data->>'postId' in
            (select id::text from posts where draft_id = '${draft}' and social_account_id = '${PLACE}');
          delete from posts where draft_id = '${draft}' and social_account_id = '${PLACE}' and status = 'scheduled';
          commit;`);
      }
    });
  }

  test('with its time ahead: one button, pressed from the keyboard, schedules it at its own time and keeps the keyboard on its row', async ({ page }) => {
    await open(page, 'Ahead');
    await expect(page.getByText('Builtiz paused posting after it went back to a copy of its data. You may have changed or posted this post since. If it is still right and not on Bluesky yet, post it as planned.')).toBeVisible();
    const button = page.getByRole('button', { name: /Post as planned/ });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: 'Messages' }).getByText('Scheduled as planned.')).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(post('Ahead')).toBe('scheduled -');
    expect(sql(`select count(*) from pgboss.job j join posts p on p.id::text = j.data->>'postId' where j.name = 'publish-post' and p.text like '%was ahead when%'`)).toBe('1');
    // The button is gone, and so are the rows once they would only repeat the bar: the keyboard is on the row, the
    // rows' one line or the bar that says Scheduled, never on nothing.
    await expect.poll(() => page.evaluate(() => { const at = document.activeElement; return at !== null && at !== document.body && at.matches('[data-post-id], [data-rows-line], [data-compose-bar][data-settled]'); })).toBe(true);
    await expect(page.locator('[data-compose-bar][data-settled="scheduled"]')).toBeVisible();
    await expect(page.getByText('Builtiz paused posting after')).toHaveCount(0);
  });

  test('with its time passed: it asks the person to look on the network, with no button to post and never "Nothing was posted"', async ({ page }) => {
    await open(page, 'Passed');
    await expect(page.getByText("Builtiz paused posting after it went back to a copy of its data, and this post's time passed. Look for it on Bluesky. If it is not there, pick a time and schedule it again.")).toBeVisible();
    await expect(page.getByRole('button', { name: /Post as planned/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Try again/ })).toHaveCount(0);
    await expect(page.getByText('Nothing was posted')).toHaveCount(0);
  });

  test('pressed just after its time passed: refused in a sentence, nothing is scheduled, and the row then says what is true', async ({ page }) => {
    await open(page, 'Turning');
    const button = page.getByRole('button', { name: /Post as planned/ });
    await expect(button).toBeVisible();
    sql(`update posts set publish_at = now() - interval '1 minute' where text like '%was turning when%'`);
    await button.click();
    await expect(page.getByRole('region', { name: 'Messages' }).getByText('Reload the post and check its social account before approving it again. Nothing new was scheduled.')).toBeVisible();
    await expect(button).toHaveCount(0);
    await expect(page.getByText("and this post's time passed. Look for it on Bluesky.")).toBeVisible();
    expect(post('Turning')).toBe('on_hold posting_paused');
    expect(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true);
  });

  test('on an account whose sign-in ended: the press is the yes, the post then waits for the reconnect, and the screen says so', async ({ page }) => {
    await open(page, 'Waiting');
    await page.getByRole('button', { name: /Post as planned/ }).click();
    await expect(page.getByRole('region', { name: 'Messages' }).getByText('This post is on hold until you reconnect Bluesky. It posts at its time only if you reconnect before then.')).toBeVisible();
    expect(post('Waiting')).toBe('on_hold needs_reconnecting');
    await expect(page.getByRole('button', { name: /Post as planned/ })).toHaveCount(0);
    await expect(page.getByText('Builtiz paused posting after')).toHaveCount(0);
    await expect(page.locator('[data-post-id]').getByRole('link', { name: /Reconnect/ }).or(page.locator('[data-post-id]').getByRole('button', { name: /Reconnect/ })).first()).toBeVisible();
    expect(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)).toBe(true);
  });
});
