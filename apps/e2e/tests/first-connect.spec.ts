import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

/** The run's own database, as scripts/run.mjs names it: never any other. */
function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test reads only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

// The API refuses network stand-ins in production, as these tests run it, so the connect itself is not made here:
// its return to the draft is tested in apps/web/lib/network-sign-in.test.ts and apps/web/lib/connect-form.test.ts.
test.describe('the first social account, from a new post (T9)', () => {
  test.afterAll(() => {
    sql(`delete from drafts where id in (select draft_id from draft_texts where text = 'My first post with Builtiz.')`);
  });

  test('opens the networks over the draft, a form network takes their place, and closing keeps the person on their words', async ({ page }) => {
    // The person starts with no social account: otherwise the draft offers no Connect, and this test would prove nothing.
    expect(sql('select count(*) from social_accounts')).toBe('0');

    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('My first post with Builtiz.');
    // The first save names the draft in the address.
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const draft = new URL(page.url()).pathname;

    await page.getByRole('button', { name: 'Connect a social account' }).click();
    const picker = page.getByRole('dialog');
    await expect(picker.getByRole('heading', { name: 'Connect a social account' })).toBeVisible();
    await picker.getByRole('button', { name: 'Connect Bluesky' }).click();

    // Bluesky's form takes the picker's place, still over the draft, with nothing lost behind it.
    const form = page.getByRole('dialog');
    await expect(form.getByPlaceholder('name.bsky.social')).toBeVisible();
    await expect(page).toHaveURL((address) => address.pathname === draft);
    await form.getByRole('button', { name: 'Close' }).first().click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL((address) => address.pathname === draft);
    await expect(page.getByRole('textbox', { name: 'Text' })).toHaveText('My first post with Builtiz.');
  });
});
