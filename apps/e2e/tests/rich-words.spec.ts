import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

/**
 * Names, tags, bold and italic in the composer, the way a person types them (Register 13 Dec, 51 to 53). The people
 * list is answered here, in the browser, so the run never asks Bluesky: the API's own search is proven by
 * apps/api/test/name-suggestions.test.ts. Nothing here is scheduled or posted.
 */

/**
 * A new post on every connected account. A new draft with no set kept in the browser starts on none (Register
 * 15 Dec), so the accounts are picked the way a person picks them: one press on All.
 */
async function newPostOnAll(page: Page): Promise<void> {
  await page.goto('/drafts/new');
  const nowhere = page.getByText('Nowhere yet', { exact: true }).locator('visible=true');
  await expect(nowhere).toBeVisible();
  await page.locator('[data-rail-all]').locator('visible=true').click();
  await expect(nowhere).toHaveCount(0);
}

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const SKY = '33333333-3333-4333-8333-555555555555';
const GRAM = '33333333-3333-4333-8333-666666666666';
const TAGGED = 'An earlier draft with a tag';

const words = (page: Page) => page.getByRole('textbox', { name: 'Text' });
const said = async (page: Page) => (await words(page).innerText()).replace(/ /g, ' ');
const people = (page: Page) => page.getByRole('listbox', { name: 'People' });

test.describe('names, tags, bold and italic in the words', () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:richwords1', 'me.bsky.social', 'Me')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${GRAM}', '${account}', 'telegram', '-1001000000777', 'release_notes', 'Release notes')`);
    const draft = sql(`insert into drafts (account_id, title) values ('${account}', '${TAGGED}') returning id`).split('\n')[0]!;
    sql(`insert into draft_texts (draft_id, text) values ('${draft}', 'Shipped it #buildinpublic')`);
  });
  test.afterAll(() => {
    sql(`delete from drafts where id in (select draft_id from draft_social_accounts where social_account_id in ('${SKY}', '${GRAM}'))`);
    sql(`delete from drafts where title = '${TAGGED}'`);
    sql(`delete from social_accounts where id in ('${SKY}', '${GRAM}')`);
  });

  test('a person found after @ is chosen with the keyboard, in plain words and in a name already marked, each search sent once', async ({ page }) => {
    const asked: string[] = [];
    await page.route('**/api/name-suggestions', async (route) => {
      const body = route.request().postDataJSON() as { query: string; socialAccountIds: string[] };
      asked.push(body.query);
      expect(body.socialAccountIds).toEqual([SKY]);
      await route.fulfill({ json: { groups: [{ socialAccountId: SKY, network: 'bluesky', people: [{ name: 'Jo Lindqvist', handle: 'jo.bsky.social' }] }] } });
    });
    await newPostOnAll(page);
    await words(page).click();
    await page.keyboard.type('Thanks @jo');
    const jo = people(page).getByRole('option', { name: 'Jo Lindqvist, @jo.bsky.social' });
    await expect(jo).toBeVisible();
    await expect(jo).toHaveAttribute('aria-selected', 'true');
    // One list for screen readers, named by what it holds.
    await expect(page.getByRole('listbox')).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: '1 person on Bluesky' })).toBeAttached();
    await page.keyboard.press('Enter');
    await expect.poll(() => said(page)).toBe('Thanks @jo.bsky.social ');

    // "@jo.bs" is already a Bluesky name as it is typed: the list still opens under it.
    await page.keyboard.type('and @jo.bs');
    await expect(people(page).getByRole('option', { name: 'Jo Lindqvist, @jo.bsky.social' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(() => said(page)).toBe('Thanks @jo.bsky.social and @jo.bsky.social ');
    await expect(people(page)).toHaveCount(0);
    expect(asked).toEqual(['jo', 'jo.bs']);
  });

  test('a Bluesky name typed key by key stays as typed, dots and all, with the cursor after it (14 Dec)', async ({ page }) => {
    await page.route('**/api/name-suggestions', (route) => route.fulfill({ json: { groups: [] } }));
    await page.goto('/drafts/new');
    await words(page).click();
    await page.keyboard.type('Thanks @jo.bsky.social for this');
    await expect.poll(() => said(page)).toBe('Thanks @jo.bsky.social for this');
  });

  test('a network ticked off and on with the keyboard keeps the keyboard on its box, and the words as typed (14 Dec)', async ({ page }) => {
    await page.route('**/api/name-suggestions', (route) => route.fulfill({ json: { groups: [] } }));
    await newPostOnAll(page);
    await words(page).click();
    await page.keyboard.type('Thanks @jo.bsky.social for this');
    const sky = page.getByRole('group', { name: 'Networks' }).getByRole('checkbox', { name: /^Bluesky/ });
    await sky.focus();
    await page.keyboard.press('Space');
    await expect(sky).not.toBeChecked();
    await expect(sky).toBeFocused();
    await page.keyboard.press('Space');
    await expect(sky).toBeChecked();
    await expect(sky).toBeFocused();
    await expect.poll(() => said(page)).toBe('Thanks @jo.bsky.social for this');
  });

  test('when the search fails, no list shows and the keys stay the words\'', async ({ page }) => {
    await page.route('**/api/name-suggestions', (route) => route.fulfill({ status: 503, json: { message: "Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute." } }));
    await newPostOnAll(page);
    await words(page).click();
    await page.keyboard.type('Hi @jo');
    await page.waitForResponse('**/api/name-suggestions');
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await page.keyboard.type('next line');
    await expect.poll(() => said(page)).toBe('Hi @jo\nnext line');
  });

  test("the person's own earlier tag is offered after # and a letter, and Escape closes the list", async ({ page }) => {
    await page.goto('/drafts/new');
    await words(page).click();
    await page.keyboard.type('Big day #bu');
    const tags = page.getByRole('listbox', { name: 'Your tags' });
    await expect(tags.getByRole('option', { name: '#buildinpublic' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tags).toHaveCount(0);
    await page.keyboard.type('i');
    await expect(tags.getByRole('option', { name: '#buildinpublic' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(() => said(page)).toBe('Big day #buildinpublic ');
  });

  test('Bold and Italic show only where the words go to Telegram, mark the words, and step out at the end of bold words', async ({ page }) => {
    await newPostOnAll(page);
    const tools = page.getByRole('toolbar', { name: 'Add to the words' });
    // Shared words going to Bluesky too: no Bold, no Italic.
    await expect(tools.getByRole('button', { name: 'Emoji' })).toBeVisible();
    await expect(tools.getByRole('button', { name: 'Bold' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Own words for a network' }).click();
    await page.getByRole('menuitem', { name: 'Write a Telegram version' }).click();
    const bold = tools.getByRole('button', { name: 'Bold' });
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
    await words(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Release ');
    // Bold on, a word, Bold off: the next words are plain.
    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('today');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.type(' ok');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('ControlOrMeta+i');
    await expect.poll(() => said(page)).toMatch(/Release \*\*today\*\* \*ok\*$/);
    await expect(tools.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'true');
    await expect(words(page).locator('.font-semibold', { hasText: 'today' })).toBeVisible();

    // The Telegram preview shows the formatting, never the stars.
    await page.getByRole('tab', { name: 'Preview' }).click();
    await page.getByRole('group', { name: 'Preview on' }).getByRole('button', { name: /^Telegram/ }).click();
    const outsideWords = (style: string) => page.locator(`span.${style}:not([contenteditable] *)`);
    await expect(outsideWords('font-semibold').filter({ hasText: /^today$/ })).toBeVisible();
    await expect(outsideWords('italic').filter({ hasText: /^ok$/ })).toBeVisible();
  });
});
