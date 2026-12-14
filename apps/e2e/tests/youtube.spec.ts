import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

/**
 * YouTube's own fields, the way a person fills them (docs/slice-recipe.md: the main paths of a slice are walked in a
 * browser): a draft with a video for a YouTube channel opens YouTube's tab, which asks for the title and who can watch;
 * what is typed and chosen is saved with the draft and is there after a reload. Nothing is scheduled or posted.
 */

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const CHANNEL = '55555555-5555-4555-8555-555555555555';
const VIDEO = '66666666-6666-4666-8666-666666666666';
let draft = '';

test.describe("YouTube's fields on a draft", () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${CHANNEL}', '${account}', 'youtube', 'UCe2eyoutubechannel01', 'shipping-notes', 'Shipping notes')`);
    // A video the worker already checked: upright and 30 seconds, so it posts as a Short.
    sql(`insert into media (id, account_id, kind, content_type, bytes, width, height, duration_ms, storage_key, etag, received_at, uploaded_at) values ('${VIDEO}', '${account}', 'video', 'video/mp4', 4000000, 1080, 1920, 30000, 'e2e/youtube.mp4', 'e2e', now(), now())`);
    draft = sql(`insert into drafts (account_id, title) values ('${account}', 'A video for YouTube') returning id`).split('\n')[0]!;
    sql(`insert into draft_texts (draft_id, text) values ('${draft}', 'What changed this week, in one minute.')`);
    sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${CHANNEL}')`);
    sql(`insert into draft_media (draft_id, media_id, position) values ('${draft}', '${VIDEO}', 0)`);
  });
  test.afterAll(() => {
    sql(`delete from drafts where id = '${draft}'`);
    sql(`delete from media where id = '${VIDEO}'`);
    sql(`delete from social_accounts where id = '${CHANNEL}'`);
  });

  test('asks for the title and who can watch, says it posts as a Short, and keeps what was chosen after a reload', async ({ page }, info) => {
    await page.goto(`/drafts/${draft}`);
    await page.getByRole('tab', { name: /YouTube/ }).click();
    const fields = page.getByRole('group', { name: 'YouTube details' });
    await expect(fields).toBeVisible();
    await expect(fields.getByText('posts as a Short')).toBeVisible();
    // The preview shows the video as a video, never as a broken picture.
    await expect(page.getByRole('article', { name: 'YouTube preview' }).first().getByLabel('Video 1')).toBeAttached();
    await expect(page.getByRole('article', { name: 'YouTube preview' }).first().locator('img[alt*="no description"]')).toHaveCount(0);
    // Nothing chosen yet: the first thing YouTube needs is said.
    await expect(fields.getByText(/title/i).last()).toBeVisible();

    await fields.getByLabel('Title').fill('Builtiz in one minute');
    await expect(fields.getByText('21 of 100')).toBeVisible();
    await fields.getByLabel('Who can watch').selectOption('unlisted');
    await fields.getByLabel('No, not made for kids').check();
    await fields.getByLabel(/Made with AI/).check();
    await page.screenshot({ path: info.outputPath('youtube-tab-wide.png'), fullPage: true });

    // Saved with the draft: the saver says so, and a reload shows the same choices.
    await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => sql(`select details->>'videoTitle' from draft_network_details where draft_id = '${draft}' and network = 'youtube'`), { timeout: 15_000 }).toBe('Builtiz in one minute');
    await page.reload();
    await page.getByRole('tab', { name: /YouTube/ }).click();
    const again = page.getByRole('group', { name: 'YouTube details' });
    await expect(again.getByLabel('Title')).toHaveValue('Builtiz in one minute');
    await expect(again.getByLabel('Who can watch')).toHaveValue('unlisted');
    await expect(again.getByLabel('No, not made for kids')).toBeChecked();
    await expect(again.getByLabel(/Made with AI/)).toBeChecked();

    await page.setViewportSize({ width: 375, height: 812 });
    await again.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('youtube-tab-narrow.png'), fullPage: true });
    // Nothing on a phone runs past the screen's edge.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
