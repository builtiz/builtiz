import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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
let byKeys = '';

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
    byKeys = sql(`insert into drafts (account_id, title) values ('${account}', 'Filled with the keyboard') returning id`).split('\n')[0]!;
    sql(`insert into draft_texts (draft_id, text) values ('${byKeys}', 'Launch notes for the week.')`);
    sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${byKeys}', '${CHANNEL}')`);
    sql(`insert into draft_media (draft_id, media_id, position) values ('${byKeys}', '${VIDEO}', 0)`);
  });
  test.afterAll(() => {
    sql(`delete from drafts where id in ('${draft}', '${byKeys}')`);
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
    await fields.getByLabel('Unlisted: only people with the link').check();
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
    await expect(again.getByLabel('Unlisted: only people with the link')).toBeChecked();
    await expect(again.getByLabel('No, not made for kids')).toBeChecked();
    await expect(again.getByLabel(/Made with AI/)).toBeChecked();

    await page.setViewportSize({ width: 375, height: 812 });
    await again.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('youtube-tab-narrow.png'), fullPage: true });
    // Nothing on a phone runs past the screen's edge.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  test('fills with a pointer and the keyboard alone: each field is reached with Tab, chosen with Space or an arrow, and kept', async ({ page }, info) => {
    await page.goto(`/drafts/${byKeys}`);
    // A real pointer: the mouse moves to the tab and presses, as a person's would.
    const tab = await page.getByRole('tab', { name: /YouTube/ }).boundingBox();
    if (!tab) throw new Error("YouTube's tab is not on the screen.");
    await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2);
    const fields = page.getByRole('group', { name: 'YouTube details' });
    await expect(fields).toBeVisible();
    const words = (await fields.innerText()).trim();
    writeFileSync(info.outputPath('youtube-tab-words.txt'), words);
    // Nothing chosen yet: the first thing YouTube needs is said, and the cover is no surprise.
    await expect(fields.getByText('YouTube picks the cover from the video.', { exact: false })).toBeVisible();

    const title = await fields.getByLabel('Title').boundingBox();
    if (!title) throw new Error('The title field is not on the screen.');
    await page.mouse.click(title.x + 10, title.y + title.height / 2);
    await page.keyboard.type('Launch notes');
    await expect(fields.getByText('12 of 100')).toBeVisible();

    // Tab reaches who can watch; Space picks the first, an arrow moves to the next, as radio buttons do.
    await page.keyboard.press('Tab');
    await expect(fields.getByLabel('Public: anyone can find it')).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await expect(fields.getByLabel('Unlisted: only people with the link')).toBeChecked();
    await expect(fields.getByLabel('Public: anyone can find it')).not.toBeChecked();

    await page.keyboard.press('Tab');
    await expect(fields.getByLabel('No, not made for kids')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(fields.getByLabel('No, not made for kids')).toBeChecked();

    await page.keyboard.press('Tab');
    await expect(fields.getByLabel(/Made with AI/)).toBeFocused();
    // The focused field shows a ring, so a keyboard user sees where they are.
    expect(await fields.getByLabel(/Made with AI/).evaluate((box) => box.closest('label')!.matches(':has(:focus-visible)'))).toBe(true);
    await page.keyboard.press('Space');
    await expect(fields.getByLabel(/Made with AI/)).toBeChecked();
    await page.screenshot({ path: info.outputPath('youtube-tab-keyboard.png'), fullPage: true });
    writeFileSync(info.outputPath('youtube-tab-words-filled.txt'), (await fields.innerText()).trim());

    await expect.poll(() => sql(`select details::text from draft_network_details where draft_id = '${byKeys}' and network = 'youtube'`), { timeout: 15_000 }).toContain('"madeWithAi": true');
    await page.reload();
    await page.getByRole('tab', { name: /YouTube/ }).click();
    const again = page.getByRole('group', { name: 'YouTube details' });
    await expect(again.getByLabel('Title')).toHaveValue('Launch notes');
    await expect(again.getByLabel('Unlisted: only people with the link')).toBeChecked();
    await expect(again.getByLabel('No, not made for kids')).toBeChecked();
    await expect(again.getByLabel(/Made with AI/)).toBeChecked();
  });

  test("on a phone, the chosen network's tab is shown whole, never cut at the edge of the tab line", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/drafts/${byKeys}`);
    // With standard text both tabs now fit. Exercise a phone with larger text (125%).
    await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
    const tab = page.getByRole('tab', { name: /YouTube/ });
    const line = page.getByRole('tablist', { name: 'Words for' });
    await expect(tab).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const [before, strip] = await Promise.all([tab.boundingBox(), line.boundingBox()]);
    if (!before || !strip) throw new Error('The tab line is not on the screen.');
    // The test means something only while the tab starts cut at the line's right edge.
    expect(before.x).toBeLessThan(strip.x + strip.width - 1);
    expect(before.x + before.width).toBeGreaterThan(strip.x + strip.width + 1);
    // A finger taps the part it can see; nothing scrolls the line first (a scripted click would).
    await page.mouse.click((before.x + strip.x + strip.width) / 2, before.y + before.height / 2);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect
      .poll(async () => {
        const [inner, outer] = await Promise.all([tab.boundingBox(), line.boundingBox()]);
        return inner && outer ? inner.x >= outer.x - 1 && inner.x + inner.width <= outer.x + outer.width + 1 : false;
      })
      .toBe(true);
  });
});
