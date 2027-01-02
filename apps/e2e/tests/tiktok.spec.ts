import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

/**
 * TikTok's tab, the way a person fills it, and the check before Schedule that carries TikTok's declaration (TikTok's
 * Content Sharing Guidelines): who can see it starts unchosen, the account's nickname is shown, and the post is
 * scheduled only from that check. The account's choices are TikTok's answer, given here at the browser's edge: the
 * API's own read of TikTok is tested against the stand-in in apps/api/test/tiktok.test.ts. Nothing is posted.
 */

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const ACCOUNT = '77777777-7777-4777-8777-777777777777';
const PHOTO = '88888888-8888-4888-8888-888888888888';
/** A second account, so the rail offers None: never posted to (nothing is scheduled on it). */
const SKY = '99999999-9999-4999-8999-999999999999';
const MUSIC = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const CHOICES = { nickname: 'Maya Builds', visibilities: ['SELF_ONLY'], commentsOff: false, duetOff: false, stitchOff: false, maxVideoSeconds: 600, mustBePrivate: false };
let draft = '';
let failing = '';
let rough = '';
let commercial = '';

/** TikTok's answer about the account, as the API passes it on. */
const answerChoices = (page: Page, status = 200) =>
  page.route(`**/api/social-accounts/${ACCOUNT}/choices`, (route) =>
    route.fulfill(status === 200 ? { status, contentType: 'application/json', body: JSON.stringify(CHOICES) } : { status, contentType: 'application/json', body: JSON.stringify({ message: "Builtiz couldn't reach TikTok to read this account's choices. Try again in 1 minute." }) }),
  );

test.describe("TikTok's tab and its declaration", () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${ACCOUNT}', '${account}', 'tiktok', 'open-e2e-tiktok', 'maya.builds', 'Maya Builds')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:e2etiktokrail', 'maya.bsky.social', 'Maya')`);
    sql(`insert into media (id, account_id, kind, content_type, bytes, width, height, storage_key, etag, received_at, uploaded_at) values ('${PHOTO}', '${account}', 'image', 'image/jpeg', 200000, 1080, 1920, 'e2e/tiktok.jpg', 'e2e', now(), now())`);
    for (const title of ['A photo for TikTok', 'TikTok cannot be read', 'What TikTok still needs', 'Commercial labels']) {
      const id = sql(`insert into drafts (account_id, title) values ('${account}', '${title}') returning id`).split('\n')[0]!;
      sql(`insert into draft_texts (draft_id, text) values ('${id}', 'Launch day: the new editor is out.')`);
      sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${id}', '${ACCOUNT}')`);
      sql(`insert into draft_media (draft_id, media_id, position) values ('${id}', '${PHOTO}', 0)`);
      if (title === 'A photo for TikTok') draft = id;
      else if (title === 'TikTok cannot be read') failing = id;
      else if (title === 'Commercial labels') commercial = id;
      else rough = id;
    }
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${ACCOUNT}'`);
    sql(`delete from drafts where id in ('${draft}', '${failing}', '${rough}', '${commercial}')`);
    sql(`delete from media where id = '${PHOTO}'`);
    sql(`delete from social_accounts where id in ('${ACCOUNT}', '${SKY}')`);
  });

  test('nothing chosen for the person; the check before Schedule names who can see it and says the declaration; the post keeps the choices', async ({ page }, info) => {
    await answerChoices(page);
    await page.goto(`/drafts/${draft}`);
    const tab = page.getByRole('tab', { name: /TikTok/ });
    // The tab says a choice is missing before it is opened.
    await expect(tab).toContainText("TikTok's choices need a look");
    await tab.click();
    const fields = page.getByRole('group', { name: 'TikTok details' });
    await expect(fields.getByText('Posts to TikTok as', { exact: false })).toBeVisible();
    await expect(fields.getByText('Maya Builds')).toBeVisible();
    // No default: before the audit TikTok offers "Only you" alone, and it is still unchosen.
    const who = fields.getByRole('combobox', { name: 'Who can see it' });
    await expect(who).toHaveValue('');
    await expect(who.locator('option')).toHaveText(['Choose an audience', 'Only you']);
    await expect(fields.getByLabel('Allow comments')).not.toBeChecked();
    await expect(fields.getByText('Choose who can see it on TikTok.')).toBeVisible();
    writeFileSync(info.outputPath('tiktok-tab-words.txt'), (await fields.innerText()).trim());

    // Branded content can't be seen by you alone, and before the audit Only you is all there is: it is greyed from
    // the start, with the reason, so it can never grey out the one choice of who can see it (review, 15 Dec).
    await fields.getByLabel(/Disclose this post/).check();
    await expect(fields.getByLabel(/Branded content/)).toBeDisabled();
    await expect(fields.getByText("Branded content needs a wider audience than Only you.")).toBeVisible();
    await expect(who).toBeEnabled();
    await fields.getByRole('combobox', { name: 'Who can see it' }).selectOption('SELF_ONLY');
    await expect(tab).toContainText("TikTok's choices need a look");
    await expect(fields.getByText('Tick Your brand or Branded content to disclose this post.')).toBeVisible();
    await fields.getByLabel(/Your brand/).check();
    await expect(tab).not.toContainText("TikTok's choices need a look");
    await fields.getByLabel(/Made with AI/).check();
    await page.screenshot({ path: info.outputPath('tiktok-tab-wide.png'), fullPage: true });
    await expect.poll(() => sql(`select details->>'visibility' from draft_network_details where draft_id = '${draft}' and network = 'tiktok'`), { timeout: 15_000 }).toBe('SELF_ONLY');
    expect(sql(`select details->>'nicknameSeen' from draft_network_details where draft_id = '${draft}' and network = 'tiktok'`)).toBe('Maya Builds');

    await page.getByRole('button', { name: /^Schedule/ }).first().click();
    const check = page.getByRole('dialog');
    await expect(check.getByText('Only you can see it')).toBeVisible();
    // The link says to screen readers that it opens in a new tab (`OutLink`), in words not drawn on the screen.
    await expect(check.getByText("By posting, you agree to TikTok's Music Usage Confirmation (opens in a new tab).")).toBeVisible();
    await expect(check.getByRole('link', { name: 'Music Usage Confirmation' })).toHaveAttribute('href', MUSIC);
    await page.screenshot({ path: info.outputPath('tiktok-check.png') });
    await check.getByRole('button', { name: /^Schedule on TikTok/ }).click();
    await expect.poll(() => sql(`select network_details->>'visibility' from posts where draft_id = '${draft}'`), { timeout: 15_000 }).toBe('SELF_ONLY');
    expect(sql(`select (network_details->>'disclose_your_brand') || ' ' || (network_details->>'made_with_ai') from posts where draft_id = '${draft}'`)).toBe('true true');

    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  test("says in words when TikTok can't be read, and reads again on Try again", async ({ page }) => {
    await answerChoices(page, 503);
    await page.goto(`/drafts/${failing}`);
    await page.getByRole('tab', { name: /TikTok/ }).click();
    const fields = page.getByRole('group', { name: 'TikTok details' });
    await expect(fields.getByText("Builtiz couldn't read your TikTok account's choices. Try again in 1 minute.")).toBeVisible();
    await page.unroute(`**/api/social-accounts/${ACCOUNT}/choices`);
    await answerChoices(page);
    await fields.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('group', { name: 'TikTok details' }).getByRole('combobox', { name: 'Who can see it' })).toBeVisible();
  });

  test('checks again after TikTok privacy changes and never preselects the only audience', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let reads = 0;
    await page.route(`**/api/social-accounts/${ACCOUNT}/choices`, route => {
      reads++;
      return route.fulfill({ json: reads === 1 ? { ...CHOICES, mustBePrivate: true, visibilities: [] } : { ...CHOICES, commentsOff: true } });
    });
    await page.goto(`/drafts/${failing}`);
    await page.getByRole('tab', { name: /TikTok/ }).click();
    const fields = page.getByRole('group', { name: 'TikTok details' });
    const retry = fields.getByRole('button', { name: 'Check again' });
    await expect(retry).toBeVisible();
    await expect(fields.getByRole('combobox')).toHaveCount(0);
    await retry.press('Enter');
    const who = fields.getByRole('combobox', { name: 'Who can see it' });
    await expect(who).toBeFocused();
    await expect(who).toHaveValue('');
    await expect(fields.getByLabel('Allow comments')).toBeDisabled();
    await expect(page.locator('[data-compose-bar] [data-main-action]')).toHaveAttribute('aria-disabled', 'true');
    await who.selectOption('SELF_ONLY');
    await expect(page.locator('[data-compose-bar] [data-main-action]')).not.toHaveAttribute('aria-disabled', 'true');
    await expect.poll(() => sql(`select details->>'visibility' from draft_network_details where draft_id = '${failing}' and network = 'tiktok'`)).toBe('SELF_ONLY');
    expect(reads).toBe(2);
    expect(sql(`select count(*) from posts where draft_id = '${failing}'`)).toBe('0');
  });

  test('a failed creator refresh blocks an earlier choice until it is checked, without erasing it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const path = `**/api/social-accounts/${ACCOUNT}/choices`;
    await answerChoices(page);
    await page.goto(`/drafts/${failing}`);
    const tab = page.getByRole('tab', { name: /TikTok/ });
    await tab.click();
    const fields = page.getByRole('group', { name: 'TikTok details' });
    const who = fields.getByRole('combobox', { name: 'Who can see it' });
    const main = page.locator('[data-compose-bar] [data-main-action]');
    await who.selectOption('SELF_ONLY');
    const stored = () => sql(`select details->>'visibility' from draft_network_details where draft_id = '${failing}' and network = 'tiktok'`);
    await expect.poll(stored).toBe('SELF_ONLY');
    await page.unroute(path);
    await answerChoices(page, 503);
    await page.reload();
    await tab.click();
    const retry = fields.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeVisible();
    await expect(main).toHaveAttribute('aria-disabled', 'true');
    expect(stored()).toBe('SELF_ONLY');
    await page.unroute(path);
    await answerChoices(page);
    await retry.press('Enter');
    await expect(who).toHaveValue('SELF_ONLY');
    await expect(main).not.toHaveAttribute('aria-disabled', 'true');
    expect(sql(`select count(*) from posts where draft_id = '${failing}'`)).toBe('0');
  });

  test('shows one commercial label and prevents an incompatible private audience', async ({ page }) => {
    // Simulate a creator with wider access. Do not send a scheduling request.
    await page.setViewportSize({ width: 820, height: 1000 });
    await page.route(`**/api/social-accounts/${ACCOUNT}/choices`, route => route.fulfill({
      json: { ...CHOICES, visibilities: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] },
    }));
    await page.goto(`/drafts/${commercial}`);
    await page.getByRole('tab', { name: /TikTok/ }).click();
    const fields = page.getByRole('group', { name: 'TikTok details' });
    const who = fields.getByRole('combobox', { name: 'Who can see it' });
    const main = page.locator('[data-compose-bar] [data-main-action]');
    await expect(who).toHaveValue('');
    await who.selectOption('PUBLIC_TO_EVERYONE');
    await fields.getByLabel(/Disclose this post/).check();
    await expect(main).toHaveAttribute('aria-disabled', 'true');
    await fields.getByLabel('Your brand').check();
    await expect(fields.getByText(/Promotional content/)).toBeVisible();
    await fields.getByLabel('Branded content', { exact: true }).check();
    await expect(fields.getByText(/Promotional content/)).toHaveCount(0);
    await expect(fields.getByText(/Paid partnership/)).toBeVisible();
    await expect(who.locator('option[value=SELF_ONLY]')).toBeDisabled();
    await expect(who).toHaveAccessibleDescription(/Untick Branded content/);
    await fields.getByLabel('Branded content', { exact: true }).uncheck();
    await expect(who.locator('option[value=SELF_ONLY]')).toBeEnabled();
    await who.selectOption('SELF_ONLY');
    await expect(fields.getByLabel('Branded content', { exact: true })).toBeDisabled();
    await expect(fields.getByText(/Promotional content/)).toBeVisible();
    expect(sql(`select count(*) from posts where draft_id = '${commercial}'`)).toBe('0');
  });

  // Seen on the first live TikTok post (15 Dec): a stale "This post goes nowhere yet." after TikTok was turned on,
  // "Schedule on TikTok" pressable before who can see it was chosen, and the declaration without TikTok's links.
  test('the bar says what TikTok still needs, an old message goes once TikTok is on, and the declaration links to TikTok', async ({ page }, info) => {
    await answerChoices(page);
    await page.goto(`/drafts/${rough}`);
    const bar = page.locator('[data-compose-bar]');
    const main = bar.locator('[data-main-action]');
    // Who can see it is not chosen: the bar says so, and its button does not invite the press.
    await expect(bar.locator('p').getByText('Choose who can see it on TikTok.')).toBeVisible();
    await expect(main).toHaveAttribute('aria-disabled', 'true');
    await expect(bar.locator('[data-bar-consent]')).toHaveCount(0);
    const mark = page.locator('[data-network-mark][data-network="tiktok"]');
    await expect(mark).toContainText('Choose');
    await page.screenshot({ path: info.outputPath('tiktok-bar-needs-choice.png') });

    // None, then TikTok on again: the message about None goes, since it is no longer true.
    await page.locator('[data-rail-none]').click();
    // The message on screen (screen readers keep the last words said in their own region).
    const message = page.locator('[data-sonner-toast]').getByText('This post goes nowhere yet.');
    await expect(message).toBeVisible();
    await mark.click();
    await expect(message).toHaveCount(0);
    // The hint under the marks follows it too, with the pointer still on TikTok.
    await expect(page.locator('[data-marks] + *').getByText(/^TikTok · /)).not.toContainText('Off');

    // Chosen in TikTok's tab: the declaration sits above the bar, its policy linked to TikTok's own page.
    await page.getByRole('tab', { name: /TikTok/ }).click();
    await page.getByRole('group', { name: 'TikTok details' }).getByRole('combobox', { name: 'Who can see it' }).selectOption('SELF_ONLY');
    await expect(main).toHaveText('Schedule on TikTok');
    await expect(main).not.toHaveAttribute('aria-disabled', 'true');
    const above = bar.locator('[data-bar-consent]');
    await expect(above).toHaveText("By posting, you agree to TikTok's Music Usage Confirmation (opens in a new tab).");
    await expect(above.getByRole('link', { name: 'Music Usage Confirmation' })).toHaveAttribute('href', MUSIC);
    await page.screenshot({ path: info.outputPath('tiktok-bar-consent.png') });

    // Post now's check says it too, linked, right above the button that agrees. Nothing is pressed there.
    await bar.getByRole('button', { name: 'Post now' }).click();
    const check = page.getByRole('dialog');
    await expect(check.getByRole('link', { name: 'Music Usage Confirmation' })).toHaveAttribute('href', MUSIC);
    await expect(check.getByRole('link', { name: 'Music Usage Confirmation' })).toHaveAttribute('target', '_blank');
    await check.getByRole('button', { name: 'Keep editing' }).click();
    await expect(check).toHaveCount(0);
  });
});
