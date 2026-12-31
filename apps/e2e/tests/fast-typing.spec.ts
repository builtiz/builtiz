import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

/**
 * Words that arrive faster than the Write screen draws them: a key held down on a slow computer, a dictation tool.
 * Each keystroke used to set state in an effect, so a commit always left React more to draw at once; past 50 in a row
 * React stops with "Maximum update depth exceeded" (error 185). Nothing here is scheduled or posted.
 */

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const SKY = '33333333-3333-4333-8333-777777777777';
const made: string[] = [];
/** Waits until the new draft is saved, and notes it so it is deleted at the end. */
async function saved(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}/);
  made.push(/[0-9a-f-]{36}/.exec(page.url())![0]);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}
const words = (page: Page) => page.getByRole('textbox', { name: 'Text' });

test.describe('words that arrive fast', () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:fasttyping1', 'fast.bsky.social', 'Fast')`);
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${SKY}'`);
    for (const id of made) sql(`delete from drafts where id = '${id}'`);
    sql(`delete from social_accounts where id = '${SKY}'`);
  });

  test('95 characters with no pause between them are all kept, and the screen never fails', async ({ page }) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.goto('/drafts/new');
    await expect(page.locator('[data-lexical-editor=true]')).toBeVisible();
    await words(page).click();
    // Over React's limit of 50 redraws in a row, and under the editor's own of 99 changes in a row.
    await page.evaluate(async () => {
      for (let i = 0; i < 95; i++) {
        document.execCommand('insertText', false, 'a');
        // Only what is already waiting runs in between, as when keys queue up behind a busy screen.
        await null;
      }
    });
    await expect(words(page)).toHaveText('a'.repeat(95));
    await saved(page);
    expect(failures).toEqual([]);
  });

  test('a refusal about the words goes away when they change', async ({ page }) => {
    await page.route('**/api/drafts/*/schedule', (route) => route.abort());
    await page.goto('/drafts/new');
    // A new draft starts on the one connected account.
    await expect(page.getByRole('button', { name: 'Bluesky, @fast.bsky.social' })).toBeVisible();
    await words(page).click();
    await page.keyboard.type('Shipped');
    await saved(page);
    await page.getByRole('button', { name: 'Post now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Post now/ }).click();
    const refusal = page.getByText("Builtiz didn't confirm your request. Reload Calendar to check before trying again.", { exact: true });
    await expect(refusal).toBeVisible();
    const check = page.getByRole('link', { name: 'Check Calendar in a new tab' });
    await expect(check).toHaveAttribute('href', '/calendar');
    await expect(check).toHaveAttribute('target', '_blank');
    await words(page).click();
    await page.keyboard.type(' today');
    await expect(refusal).toHaveCount(0);
  });
});
