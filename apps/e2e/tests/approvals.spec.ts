import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import type { ApprovalDraft, ScheduledMany } from '@builtiz/contracts';
import { E2E } from '../ports.mjs';

/**
 * Approvals, the way a person uses it (docs/slice-recipe.md: the main paths of a slice are walked in a browser):
 * drafts an AI assistant wrote wait there; the menu counts them; a row says what each chosen network still needs
 * before it can post; Approve all leaves such a row out and names it, and its Undo brings the batch back; one row is
 * approved alone with the keyboard; one is deleted and brought back. Nothing reaches a network: no worker posts here
 * before the tests end, and every post made is moved back or removed.
 */

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

const CLIENT = '77777777-7777-4777-8777-777777777701';
const ASSISTANT = '77777777-7777-4777-8777-777777777702';
const SKY = '77777777-7777-4777-8777-777777777703';
const GRAM = '77777777-7777-4777-8777-777777777704';
const TUBE = '77777777-7777-4777-8777-777777777705';
const VIDEO = '77777777-7777-4777-8777-777777777706';

const PLAIN = 'Plain launch note';
const NO_PICTURE = 'Instagram without a picture';
const FOR_YOUTUBE = 'Video for YouTube';
const NO_CHANNEL = 'Choices and no channel';
const ARRIVES = 'Written meanwhile';
const TO_DELETE = 'One to delete';
const ALONE = 'One to approve alone';
const ids = new Map<string, string>();

const rows = (page: Page) => page.locator('li[data-approval-row]');
const group = (page: Page, which: 'ready' | 'needs') => page.locator(`section[data-group="${which}"] li[data-approval-row]`);
const approveAll = (page: Page) => page.locator('[data-approve-all]:visible');
const showAll = (page: Page, title: string) => row(page, title).getByRole('button', { name: `Show all: ${title}` });
const deleteRow = async (page: Page, title: string) => {
  await row(page, title).getByRole('button', { name: `More for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
};
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
/** The keyboard is on a row's own main button (Approve, Edit or a time): where it goes when the row it was in leaves. */
const onARowsButton = (page: Page) => page.evaluate(() => document.activeElement?.hasAttribute('data-row-main') === true && document.activeElement.closest('[data-approval-row]') !== null);
const menuCount = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }).locator('[data-slot="menu-count"]');
const message = (page: Page) => page.locator('[data-sonner-toast]').last();
const postsOf = (title: string) => Number(sql(`select count(*) from posts where draft_id = '${ids.get(title)}' and status <> 'canceled'`));

test.describe('Approvals', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into auth_oauth_clients (id, client_id, name, redirect_addresses, token_auth_method, grant_types, response_types) values ('${CLIENT}', 'e2e-approvals.example', 'Approvals test assistant', array['https://e2e-approvals.example/callback'], 'none', array['authorization_code'], array['code'])`);
    sql(`insert into assistants (id, account_id, user_id, client_id, name, client_address, can_post, connected_at) select '${ASSISTANT}', '${account}', u.id, 'e2e-approvals.example', 'Claude', 'e2e-approvals.example', true, now() from auth_users u order by u.created_at limit 1`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:e2eapprovals', 'ada.bsky.social', 'Ada')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${GRAM}', '${account}', 'instagram', 'e2e-approvals-instagram', 'ada.builds', 'Ada Builds')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${TUBE}', '${account}', 'youtube', 'UCe2eapprovalschannel1', 'ada-ships', 'Ada ships')`);
    sql(`insert into media (id, account_id, kind, content_type, bytes, width, height, duration_ms, storage_key, etag, received_at, uploaded_at) values ('${VIDEO}', '${account}', 'video', 'video/mp4', 4000000, 1080, 1920, 30000, 'e2e/approvals.mp4', 'e2e', now(), now())`);
    // Each draft is created a second after the one before. The screen shows newest first in each group.
    const seeded: Array<[string, string[]]> = [
      [PLAIN, [SKY]],
      [NO_PICTURE, [SKY, GRAM]],
      [FOR_YOUTUBE, [TUBE]],
      [NO_CHANNEL, [SKY]],
      [TO_DELETE, [SKY]],
      [ALONE, [SKY]],
    ];
    seeded.forEach(([title, accounts], at) => {
      const id = sql(`insert into drafts (account_id, title, assistant_id, proposed_publish_at, created_at) values ('${account}', '${title}', '${ASSISTANT}', now() + interval '1 day', now() - interval '${seeded.length - at} seconds') returning id`).split('\n')[0]!;
      ids.set(title, id);
      sql(`insert into draft_texts (draft_id, text) values ('${id}', 'What shipped this week, in a few words.')`);
      for (const one of accounts) sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${id}', '${one}')`);
    });
    // A saved version on a different network should not appear for a draft already assigned to Bluesky.
    sql(`insert into draft_versions (draft_id, network, text) values ('${ids.get(NO_CHANNEL)}', 'linkedin', 'Unused LinkedIn version')`);
    sql(`insert into draft_media (draft_id, media_id, position) values ('${ids.get(FOR_YOUTUBE)}', '${VIDEO}', 0)`);
    // The title and who can watch, as an assistant sends them; made for kids is the person's alone, so it is missing.
    for (const title of [FOR_YOUTUBE, NO_CHANNEL]) sql(`insert into draft_network_details (draft_id, network, details) values ('${ids.get(title)}', 'youtube', '{"videoTitle":"One minute of shipping","visibility":"unlisted"}')`);
  });
  test.afterAll(() => {
    const drafts = [...ids.values()].map((id) => `'${id}'`).join(', ');
    sql(`delete from posts where draft_id in (${drafts})`);
    sql(`delete from drafts where id in (${drafts})`);
    sql(`delete from media where id = '${VIDEO}'`);
    sql(`delete from social_accounts where id in ('${SKY}', '${GRAM}', '${TUBE}')`);
    sql(`delete from assistants where id = '${ASSISTANT}'`);
    sql(`delete from auth_oauth_clients where id = '${CLIENT}'`);
  });

  test('the menu counts the drafts that wait, and a row says what each chosen network still needs', async ({ page }, info) => {
    // This fixture has no stored bytes. Hold the first-frame request until we have checked the video element.
    let releaseVideo = () => {};
    const waiting = new Promise<void>((resolve) => { releaseVideo = resolve; });
    await page.route(`**/api/media/${VIDEO}/file`, async (route) => {
      await waiting;
      await route.fulfill({ status: 404 });
    });
    await page.goto('/');
    // On Write, before Approvals is opened: the count is there, beside the place.
    await expect(menuCount(page)).toHaveText('6');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }).click();
    await expect(rows(page)).toHaveCount(6);
    // Two groups: what Approve all sends, and what needs a change first.
    await expect(group(page, 'ready')).toHaveCount(4);
    await expect(group(page, 'needs')).toHaveCount(2);
    expect(await group(page, 'ready').evaluateAll((elements) => elements.map((el) => el.getAttribute('data-approval-row'))))
      .toEqual([ALONE, TO_DELETE, NO_CHANNEL, PLAIN].map((title) => ids.get(title)));
    expect(await group(page, 'needs').evaluateAll((elements) => elements.map((el) => el.getAttribute('data-approval-row'))))
      .toEqual([FOR_YOUTUBE, NO_PICTURE].map((title) => ids.get(title)));
    // Creation metadata is visible before opening the row and refers to when the assistant saved the draft.
    for (const title of [PLAIN, NO_PICTURE, FOR_YOUTUBE, NO_CHANNEL, TO_DELETE, ALONE]) {
      const draft = row(page, title);
      await expect(draft.getByText('From Claude', { exact: true })).toBeVisible();
      await expect(draft).toContainText('Created');
      const created = draft.locator('time[datetime]');
      await expect(created).toBeVisible();
      await expect(created).toContainText(/\b\d{1,2}:\d{2}:\d{2}\s*[AP]M\b/);
      const savedAt = Number(sql(`select floor(extract(epoch from created_at) * 1000) from drafts where id = '${ids.get(title)}'`));
      expect(Date.parse((await created.getAttribute('datetime')) ?? '')).toBe(savedAt);
    }
    await expect(row(page, NO_PICTURE)).toHaveAttribute('data-approval-row', ids.get(NO_PICTURE)!);
    await expect(group(page, 'needs').filter({ hasText: NO_PICTURE })).toHaveCount(1);

    // Instagram with no image or video: one short chip, its whole sentence for a screen reader, and Edit as the row's button.
    await expect(row(page, NO_PICTURE).locator('[data-row-chips]')).toContainText('No video or images');
    await expect(row(page, NO_PICTURE).locator('[data-row-chips]')).toContainText('Instagram needs a video or images.');
    await expect(row(page, NO_PICTURE).getByRole('link', { name: `Edit: ${NO_PICTURE}` })).toBeVisible();
    await expect(row(page, NO_PICTURE).getByRole('button', { name: `Approve & schedule: ${NO_PICTURE}` })).toHaveCount(0);
    await expect(row(page, PLAIN).locator('[data-row-chips]')).toHaveCount(0);
    await expect(row(page, PLAIN).getByText('@ada.bsky.social', { exact: true })).toBeVisible();
    await expect(row(page, PLAIN).getByRole('button', { name: `Approve & schedule: ${PLAIN}` })).toBeVisible();
    // Show all says each need in a whole sentence, with what to do.
    await showAll(page, NO_PICTURE).click();
    await expect(row(page, NO_PICTURE).locator('[data-row-needs]')).toHaveText('Instagram needs a video or images.Press Edit to change it.');
    // And the post as each chosen network shows it, one network at a time, by keyboard too.
    const previews = row(page, NO_PICTURE).getByRole('tablist', { name: `Preview: ${NO_PICTURE}` });
    await expect(previews.getByRole('tab')).toHaveText(['Bluesky', 'Instagram']);
    await previews.getByRole('tab', { name: 'Bluesky' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(previews.getByRole('tab', { name: 'Instagram' })).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, NO_PICTURE).getByRole('article', { name: 'Instagram preview' })).toBeVisible();

    // YouTube: its choices are one press away, with what is still missing; its row waits under Needs a change.
    const youtube = row(page, FOR_YOUTUBE);
    await expect(youtube.getByText("YouTube's choices")).toBeVisible();
    await expect(youtube.getByText('On YouTube', { exact: true })).toHaveCount(0);
    await showAll(page, FOR_YOUTUBE).click();
    await expect(youtube.getByText('On YouTube', { exact: true })).toBeVisible();
    await expect(youtube.getByText('Title: One minute of shipping')).toBeVisible();
    await expect(youtube.getByText('Made for kids: not answered yet')).toBeVisible();
    // Its preview is the post as YouTube shows it: the video under the words, as in the composer.
    await expect(youtube.locator('[data-preview-images]')).toBeVisible();
    await expect(youtube.locator('[data-row-needs]')).toHaveText('YouTube asks whether the video is made for kids.Press Edit to change it.');
    // The same choices saved on a draft that posts to no YouTube channel: no box, and nothing asked.
    await expect(row(page, NO_CHANNEL).getByText('Unused LinkedIn version', { exact: true })).toHaveCount(0);
    await showAll(page, NO_CHANNEL).click();
    await expect(row(page, NO_CHANNEL).getByText('Unused LinkedIn version', { exact: true })).toHaveCount(0);
    await expect(row(page, NO_CHANNEL).getByText('On YouTube', { exact: true })).toHaveCount(0);
    await expect(row(page, NO_CHANNEL).locator('[data-row-needs]')).toHaveCount(0);

    // A video without a poster reads its own first frame. A missing file must not hide its duration or original link.
    const files = youtube.getByRole('list', { name: '1 video' });
    await expect(files.locator('li[data-kind="video"] video')).toBeAttached();
    await expect(files.locator('img')).toHaveCount(0);
    await expect(files.getByText('0:30')).toBeVisible();
    await expect(files.getByRole('link', { name: 'Open video 1' })).toHaveAttribute('href', `/api/media/${VIDEO}/file`);
    await files.scrollIntoViewIfNeeded();
    releaseVideo();
    await expect(files.getByText('Preview unavailable')).toBeVisible();
    await expect(files.getByText('0:30')).toBeVisible();
    await expect(files.getByRole('link', { name: 'Open video 1' })).toBeVisible();

    // Four of the six can go: the button says so before the press.
    // The whole Ready card goes, so the button says all; the time is heard with the row, as it is seen.
    await expect(approveAll(page)).toHaveText('Approve & schedule all 4');
    await expect(row(page, PLAIN).getByRole('button', { name: /^Tomorrow, .+, change time for Plain launch note$/ })).toBeVisible();
    await page.screenshot({ path: info.outputPath('approvals-wide.png'), fullPage: true });
  });

  test('a lost scheduling reply needs a fresh read before another press', async ({ page }) => {
    let presses = 0;
    await page.route('**/api/drafts/schedule-many', route => {
      presses++;
      return route.fulfill({ status: 504 });
    });
    await page.goto('/approvals');
    await expect(approveAll(page)).toHaveText('Approve & schedule all 4');
    await approveAll(page).click();
    const warning = page.getByRole('alert').filter({ hasText: "couldn't confirm scheduling" });
    await expect(warning).toBeFocused();
    await expect(warning.getByRole('link', { name: 'Open Scheduled' })).toHaveAttribute('href', '/?view=scheduled');
    await expect(approveAll(page)).toBeDisabled();
    await page.getByRole('button', { name: 'Refresh drafts' }).click();
    await expect(warning).toHaveCount(0);
    await expect(approveAll(page)).toBeEnabled();
    expect(presses).toBe(1);
  });

  test('only drafts with every destination visible can be approved, including after a failed load', async ({ page }, info) => {
    const second = '77777777-7777-4777-8777-777777777707';
    const draft = ids.get(PLAIN)!;
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      select '${second}', account_id, 'bluesky', 'did:plc:e2eother', 'other.bsky.social', 'Other' from drafts where id = '${draft}'`);
    try {
      sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${second}')`);
      let mode: 'failed' | 'partial' | 'complete' = 'failed';
      await page.route('**/api/social-accounts', async (route) => {
        if (mode === 'failed') return route.fulfill({ status: 503, json: {} });
        if (mode === 'complete') return route.continue();
        const response = await route.fetch();
        const data = await response.json();
        await route.fulfill({ response, json: { ...data, accounts: data.accounts.filter((item: { id: string }) => item.id !== second) } });
      });
      await page.goto('/approvals');
      const retry = row(page, PLAIN).getByRole('button', { name: `Try again: ${PLAIN}` });
      const approve = row(page, PLAIN).getByRole('button', { name: `Approve & schedule: ${PLAIN}` });
      const reload = page.getByRole('button', { name: 'Try again', exact: true });
      await expect(reload).toBeVisible();
      await expect(retry).toHaveCount(0);
      await expect(approve).toHaveCount(0);
      await expect(approveAll(page)).toHaveCount(0);

      await page.setViewportSize({ width: 1280, height: 900 });
      await page.screenshot({ path: info.outputPath('accounts-unavailable.png'), fullPage: true });
      mode = 'partial';
      await reload.click();
      await expect(approveAll(page)).toHaveText('Approve & schedule all 3');
      await expect(group(page, 'needs').filter({ hasText: PLAIN })).toHaveCount(1);
      await expect(approve).toHaveCount(0);
      await expect(retry).toBeVisible();

      await page.setViewportSize({ width: 375, height: 812 });
      await expect(row(page, PLAIN)).toContainText("Builtiz couldn't load every social account for this draft.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      await retry.evaluate((button) => button.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: info.outputPath('accounts-partial.png') });
      mode = 'complete';
      await retry.press('Enter');
      await expect(approve).toBeFocused();
      await expect(approveAll(page)).toHaveText('Approve & schedule all 4');
      expect(postsOf(PLAIN)).toBe(0);
    } finally {
      sql(`delete from draft_social_accounts where draft_id = '${draft}' and social_account_id = '${second}'`);
      sql(`delete from social_accounts where id = '${second}'`);
    }
  });

  test('a new proposal cannot enter a second batch when approving a different row', async ({ page }) => {
    const id = ids.get(PLAIN)!;
    sql(`update drafts set proposed_publish_at = null where id = '${id}'`);
    try {
      await page.goto('/approvals');
      await expect(group(page, 'needs').filter({ hasText: PLAIN })).toHaveCount(1);
      sql(`update drafts set proposed_publish_at = now() + interval '1 day' where id = '${id}'`);
      await row(page, ALONE).getByRole('button', { name: `Approve & schedule: ${ALONE}` }).click();
      await expect(page.locator('[data-list-behind]')).toContainText('Refresh drafts');
      await expect(group(page, 'needs').filter({ hasText: PLAIN })).toHaveCount(1);
      await expect(approveAll(page)).toBeDisabled();
      await page.getByRole('button', { name: 'Refresh drafts' }).click();
      await expect(group(page, 'ready').filter({ hasText: PLAIN })).toHaveCount(1);
      await expect(approveAll(page)).toBeEnabled();
      expect(postsOf(PLAIN)).toBe(0);
      await message(page).getByRole('button', { name: 'Undo' }).click();
      await expect(row(page, ALONE)).toHaveCount(1);
    } finally {
      sql(`update drafts set proposed_publish_at = now() + interval '1 day' where id = '${id}'`);
    }
  });

  test('one row is approved alone with the keyboard, and its Undo brings it back', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(6);
    // A time chosen from the row's menu: when its sheet closes, the keyboard is back on that menu's button, never lost.
    const more = row(page, ALONE).getByRole('button', { name: `More for ${ALONE}` });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Change time' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Change time' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await row(page, ALONE).getByRole('button', { name: `Approve & schedule: ${ALONE}` }).focus();
    await page.keyboard.press('Enter');
    await expect(message(page)).toContainText('Scheduled 1 post.');
    await expect(row(page, ALONE)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    expect(postsOf(ALONE)).toBe(1);
    // The row the keyboard was in is gone: it is on the next row's button, never lost on the page.
    await expect.poll(() => onARowsButton(page)).toBe(true);

    // A row that cannot go has no Approve & schedule: its button is the fix.
    await expect(row(page, NO_PICTURE).getByRole('button', { name: `Approve & schedule: ${NO_PICTURE}` })).toHaveCount(0);
    expect(postsOf(NO_PICTURE)).toBe(0);

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(message(page)).toContainText('Moved 1 post back. It waits here again.');
    await expect(row(page, ALONE)).toHaveCount(1);
    await expect(menuCount(page)).toHaveText('6');
    expect(postsOf(ALONE)).toBe(0);

    await expect(group(page, 'ready')).toHaveCount(4);
  });

  test('a lost Undo reply reloads Approvals without sending a second request', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(6);
    await row(page, ALONE).getByRole('button', { name: `Approve & schedule: ${ALONE}` }).click();
    await expect(message(page)).toContainText('Scheduled 1 post.');
    expect(postsOf(ALONE)).toBe(1);
    let writes = 0;
    await page.route('**/api/posts/cancel-many', async (route) => {
      writes++;
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort('failed');
    });
    await message(page).getByRole('button', { name: 'Undo' }).click();
    const warning = "Builtiz couldn't confirm the undo. Check Scheduled before trying again.";
    await expect(message(page).getByText(warning, { exact: true })).toBeVisible();
    await expect(page.locator('#messages-alert')).toHaveAttribute('role', 'alert');
    await expect(page.locator('#messages-alert')).toHaveText(warning);
    await expect(row(page, ALONE)).toBeVisible();
    await expect(menuCount(page)).toHaveText('6');
    expect(postsOf(ALONE)).toBe(0);
    expect(writes).toBe(1);
  });

  test('one row is deleted at once, and its Undo brings it back to the list and the count', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(6);
    await deleteRow(page, TO_DELETE);
    await expect(message(page)).toContainText('Draft deleted.');
    await expect(row(page, TO_DELETE)).toHaveCount(0);
    await expect(menuCount(page)).toHaveText('5');
    expect(sql(`select deleted_at is not null from drafts where id = '${ids.get(TO_DELETE)}'`)).toBe('t');
    await expect.poll(() => onARowsButton(page)).toBe(true);

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(row(page, TO_DELETE)).toHaveCount(1);
    await expect(menuCount(page)).toHaveText('6');
    expect(sql(`select deleted_at is null from drafts where id = '${ids.get(TO_DELETE)}'`)).toBe('t');

    // Deleted for good this time: Approve all below never sees it.
    await deleteRow(page, TO_DELETE);
    await expect(row(page, TO_DELETE)).toHaveCount(0);
    await expect(menuCount(page)).toHaveText('5');
  });

  test('Approve all leaves out the rows a network still needs something for, names them, and its Undo moves the batch back', async ({ page }, info) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(5);
    await expect(approveAll(page)).toHaveText('Approve & schedule all 3');
    await approveAll(page).click();
    await expect(message(page)).toContainText(`Scheduled 3 posts. Left out: "${FOR_YOUTUBE}" and "${NO_PICTURE}". What each needs is under it.`);
    // The two left out stay, each with its reason; nothing was scheduled for them.
    await expect(rows(page)).toHaveCount(2);
    await expect(group(page, 'needs')).toHaveCount(2);
    await expect(row(page, NO_PICTURE).locator('[data-row-chips]')).toContainText('Instagram needs a video or images.');
    await expect(row(page, FOR_YOUTUBE).locator('[data-row-chips]')).toContainText('YouTube asks whether the video is made for kids.');
    await expect(menuCount(page)).toHaveText('2');
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) expect(postsOf(title)).toBe(1);
    for (const title of [NO_PICTURE, FOR_YOUTUBE]) expect(postsOf(title)).toBe(0);
    // The last ready row took its card with it. Focus stays on the remaining group.
    await expect(page.locator('section[data-group="ready"]')).toHaveCount(0);
    await expect(page.locator('section[data-group="needs"] > [tabindex="-1"]')).toBeFocused();
    await expect(approveAll(page)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('approvals-left-out.png'), fullPage: true });

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(message(page)).toContainText('Moved 3 posts back. They wait here again.');
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) expect(postsOf(title)).toBe(0);
  });

  test('with every Ready row skipped, Approve all says so, and a lone row leaves the card its one Approve', async ({ page }) => {
    await page.goto('/approvals');
    await expect(group(page, 'ready')).toHaveCount(3);
    const skip = async (title: string, item: 'Skip' | 'Include') => {
      await row(page, title).getByRole('button', { name: `More for ${title}` }).click();
      await page.getByRole('menuitem', { name: item }).click();
      // While a menu is open the rest of the page is hidden from the reader: wait until it has closed, or a check of
      // what the page holds would see nothing and pass.
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    await skip(PLAIN, 'Skip');
    await skip(NO_CHANNEL, 'Skip');
    // One row left to send: the card's button is its Approve, so the row has none of its own.
    await expect(approveAll(page)).toHaveText('Approve & schedule 1');
    await expect(row(page, ALONE).getByRole('button', { name: `Approve & schedule: ${ALONE}` })).toHaveCount(0);
    await skip(ALONE, 'Skip');
    await expect(page.locator('section[data-group="ready"] h2')).toHaveText('Ready · 3, 3 skipped');
    // Counted over the Ready card: the two under Needs a change are not the person's skips.
    await approveAll(page).click();
    await expect(message(page)).toContainText('You skipped every draft. Nothing was scheduled.');
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) expect(postsOf(title)).toBe(0);
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) await skip(title, 'Include');
    await expect(approveAll(page)).toHaveText('Approve & schedule all 3');
  });

  test('a large ready group leaves the last draft for a later batch and Undo moves only the approved posts back', async ({ page }) => {
    const at = Date.now();
    const publishAt = new Date(at + 86_400_000).toISOString();
    const drafts: ApprovalDraft[] = Array.from({ length: 51 }, (_, index) => ({
      id: `77777777-7777-4777-8677-${String(index + 1).padStart(12, '0')}`,
      title: `Batch draft ${index + 1}`,
      excerpt: 'A sample studio update.',
      text: 'A sample studio update.',
      versions: {},
      revision: 2,
      socialAccountIds: [SKY],
      proposedPublishAt: publishAt,
      writtenBy: 'Claude',
      createdAt: new Date(at - index * 1_000).toISOString(),
    }));
    const firstBatch = drafts.slice(0, 50);
    const later = drafts[50]!;
    const receipt: ScheduledMany = {
      results: firstBatch.map((draft, index) => ({
        id: draft.id,
        outcome: 'scheduled',
        posts: [{
          id: `77777777-7777-4777-8678-${String(index + 1).padStart(12, '0')}`,
          draftId: draft.id,
          title: draft.title,
          text: draft.text,
          state: 'scheduled',
          publishAt,
          postedAt: null,
          network: 'bluesky',
          socialAccount: { id: SKY, network: 'bluesky', handle: 'ada.bsky.social', name: 'Ada', state: 'connected' },
          url: null,
          problem: null,
          changed: false,
          scheduledBy: null,
        }],
        leftOut: [],
      })),
    };
    const postIds = receipt.results.flatMap(result => result.outcome === 'scheduled' ? result.posts.map(post => post.id) : []);
    let waiting = drafts;
    const scheduleWrites: unknown[] = [];
    const undoWrites: unknown[] = [];
    await page.route(url => url.pathname === '/api/approvals', route => route.fulfill({ json: { drafts: waiting, total: waiting.length } }));
    await page.route('**/api/approvals/count', route => route.fulfill({ json: { total: waiting.length } }));
    await page.route('**/api/drafts/schedule-many', route => {
      scheduleWrites.push(route.request().postDataJSON());
      waiting = [later];
      return route.fulfill({ json: receipt });
    });
    await page.route('**/api/posts/cancel-many', route => {
      undoWrites.push(route.request().postDataJSON());
      waiting = drafts;
      return route.fulfill({ json: { canceled: postIds, kept: [] } });
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/approvals');
    const ready = group(page, 'ready');
    const button = approveAll(page);
    const deferredRow = page.locator(`[data-approval-row="${later.id}"]`);
    await expect(ready).toHaveCount(51);
    await expect(page.locator('section[data-group="ready"] h2')).toHaveText('Ready · 51');
    await expect(button).toHaveText('Approve & schedule 50');
    await expect(button).toHaveAccessibleDescription(/first 50 ready drafts.*1 other ready draft stays for a later batch/);
    await expect(deferredRow.getByText('Later batch', { exact: true })).toBeVisible();
    await expect(ready.filter({ hasText: 'Later batch' })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(button).toBeInViewport();

    await button.click();
    await expect(message(page)).toContainText('Scheduled 50 posts.');
    await expect(message(page)).toContainText('1 other ready draft stays for a later batch.');
    await expect(ready).toHaveCount(1);
    await expect(deferredRow).toBeVisible();
    await expect(button).toHaveText('Approve & schedule 1');
    await expect(button).toBeEnabled();
    expect(scheduleWrites).toEqual([{ items: firstBatch.map(draft => ({
      id: draft.id, revision: draft.revision, publishAt, socialAccountIds: [SKY],
    })) }]);

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(message(page)).toContainText('Moved 50 posts back. They wait here again.');
    await expect(ready).toHaveCount(51);
    await expect(button).toHaveText('Approve & schedule 50');
    await expect(button).toBeEnabled();
    await expect(deferredRow.getByText('Later batch', { exact: true })).toBeVisible();
    expect(undoWrites).toEqual([{ ids: postIds }]);
    expect(scheduleWrites).toHaveLength(1);
  });

  test('on a phone nothing runs past the edge, and the menu still shows its count', async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    await expect(menuCount(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Every button of a row is whole on the screen, and Approve all sits at the foot, in reach of a thumb.
    for (const [title, control] of [
      [NO_PICTURE, row(page, NO_PICTURE).getByRole('link', { name: `Edit: ${NO_PICTURE}` })],
      [NO_PICTURE, row(page, NO_PICTURE).getByRole('button', { name: `More for ${NO_PICTURE}` })],
      [PLAIN, row(page, PLAIN).getByRole('button', { name: `Approve & schedule: ${PLAIN}` })],
      [PLAIN, showAll(page, PLAIN)],
    ] as const) {
      const box = await control.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 375, title).toBe(true);
    }
    const foot = await approveAll(page).boundingBox();
    expect(foot!.y + foot!.height).toBeGreaterThan(812 - 80);
    await page.screenshot({ path: info.outputPath('approvals-narrow.png'), fullPage: true });
  });

  test('a draft written while the list is open is announced, and joins only when the person asks for it', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page).first()).toBeVisible();
    const refresh = page.getByRole('button', { name: 'Refresh drafts' });
    await expect(refresh).toBeVisible();
    const before = await rows(page).count();
    const button = await approveAll(page).textContent();
    const account = sql('select id from accounts order by created_at limit 1');
    const id = sql(`insert into drafts (account_id, title, assistant_id, proposed_publish_at) values ('${account}', '${ARRIVES}', '${ASSISTANT}', now() + interval '1 day') returning id`).split('\n')[0]!;
    ids.set(ARRIVES, id);
    sql(`insert into draft_texts (draft_id, text) values ('${id}', 'Written while the list was open.')`);
    sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${id}', '${SKY}')`);
    // The person comes back to the window: the menu reads its count again.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(menuCount(page)).toHaveText(String(before + 1));
    await expect(page.locator('[data-list-behind]')).toContainText('1 more draft is waiting.');
    // Nothing joined the list by itself: Approve all still names what the person has read.
    await expect(rows(page)).toHaveCount(before);
    await expect(row(page, ARRIVES)).toHaveCount(0);
    await expect(approveAll(page)).toHaveText(button ?? '');
    await refresh.click();
    await expect(row(page, ARRIVES)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(before + 1);
    await expect(group(page, 'ready').first()).toHaveAttribute('data-approval-row', id);
    await expect(page.locator('[data-list-behind]')).toHaveCount(0);
    // Revisions can also change when the count stays the same. Refresh explicitly reads the current draft again.
    const createdAt = await row(page, ARRIVES).locator('time[datetime]').getAttribute('datetime');
    sql(`update draft_texts set text = 'A new revision of the same draft.' where draft_id = '${id}'`);
    sql(`update drafts set revision = revision + 1 where id = '${id}'`);
    await expect(row(page, ARRIVES)).toContainText('Written while the list was open.');
    await expect(refresh).toBeVisible();
    await refresh.click();
    await expect(row(page, ARRIVES)).toContainText('A new revision of the same draft.');
    await expect(row(page, ARRIVES).locator('time[datetime]')).toHaveAttribute('datetime', createdAt!);
    await expect(menuCount(page)).toHaveText(String(before + 1));
  });

  test('a draft with no time waits under Needs a change, and a time chosen moves it to Ready with the keyboard on its Approve', async ({ page }) => {
    sql(`update drafts set proposed_publish_at = null where id = '${ids.get(PLAIN)}'`);
    await page.goto('/approvals');
    await expect(group(page, 'needs').filter({ hasText: PLAIN })).toHaveCount(1);
    await expect(row(page, PLAIN).locator('[data-row-chips]')).toContainText('No posting time');
    await showAll(page, PLAIN).click();
    await row(page, PLAIN).getByRole('button', { name: `Choose time: ${PLAIN}` }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Use / }).click();
    // Drawn again under Ready: still open, and the keyboard on its Approve.
    await expect(group(page, 'ready').filter({ hasText: PLAIN })).toHaveCount(1);
    await expect(row(page, PLAIN).getByRole('button', { name: `Show less: ${PLAIN}` })).toBeVisible();
    await expect(row(page, PLAIN).getByRole('button', { name: `Approve & schedule: ${PLAIN}` })).toBeFocused();
  });

  test('with nothing waiting and an assistant connected, the empty screen says to ask it, never to connect one', async ({ page }) => {
    const drafts = [...ids.values()].map((id) => `'${id}'`).join(', ');
    sql(`update drafts set deleted_at = now() where id in (${drafts})`);
    await page.goto('/approvals');
    await expect(page.getByText('No drafts to review')).toBeVisible();
    await expect(page.getByText('Ask Claude to draft a post, then review it here.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'New post' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Connect an AI assistant' })).toHaveCount(0);
    await page.getByRole('link', { name: 'New post' }).click();
    await expect(page).toHaveURL(/\/drafts\/new$/);
    await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeEditable();
    await page.setViewportSize({ width: 320, height: 812 });
    const action = page.locator('[data-main-action] span');
    await expect(action).toBeVisible();
    expect(await action.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  });

  test('brand voice is opt-in and reusable on another signed-in device', async ({ page, browser }, info) => {
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto('/settings#ai-assistants');
    const name = 'Library voice';
    const sample = 'Short on time? Drop by for a book.';
    const request = page.getByRole('textbox', { name: 'Start a draft in chat' });
    await expect(request).not.toHaveValue(/Drop by/);
    await page.getByText('Brand voice (optional)', { exact: true }).click();
    await page.getByLabel('Writing sample').fill(sample);
    await expect(request).toHaveValue(/Drop by/);
    await page.getByRole('button', { name: 'Save as template', exact: true }).click();
    await page.getByLabel('Template name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Save template', exact: true }).click();
    await expect(page.getByText('Saved across devices.', { exact: false })).toBeVisible();
    const templateId = await page.getByRole('combobox', { name: 'Saved templates', exact: true }).inputValue();
    expect(templateId).toMatch(/^[a-f0-9-]{36}$/);
    const other = await browser.newContext({ storageState: '.auth/person.json', viewport: { width: 820, height: 1024 } });
    try {
      const tablet = await other.newPage();
      await tablet.goto(E2E.appUrl + '/settings#ai-assistants');
      const request2 = tablet.getByRole('textbox', { name: 'Start a draft in chat' });
      await expect(request2).not.toHaveValue(/Drop by/);
      await tablet.getByText('Brand voice (optional)', { exact: true }).click();
      await tablet.getByRole('combobox', { name: 'Saved templates', exact: true }).selectOption({ label: name });
      await expect(request2).toHaveValue(/Drop by/);
      await tablet.getByRole('button', { name: 'Remove from request' }).click();
      await expect(request2).not.toHaveValue(/Drop by/);
      await expect(tablet.getByRole('combobox', { name: 'Saved templates', exact: true }).locator('option', { hasText: name })).toHaveCount(1);
      for (const width of [1280, 820, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await page.getByLabel('Your idea (optional)').fill('Our Sunday hours start this week.');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.getByRole('region', {name: 'AI assistants', exact: true}).screenshot({path: info.outputPath(`voice-${width}.png`), animations: 'disabled'});
      }
    } finally {
      await other.close();
      sql(`delete from post_templates where id = '${templateId}'`);
    }
  });

  test('a connected writer can copy a request, return to Approvals and see the first draft', async ({ page }, info) => {
    // This journey also runs on its own, without the preceding empty-state test.
    const existing = [...ids.values()].map(id => `'${id}'`).join(', ');
    if (existing) sql(`update drafts set deleted_at = now() where id in (${existing}) and deleted_at is null`);
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } },
    }));
    const copy = page.getByRole('button', { name: 'Copy request' });
    const request = page.getByRole('textbox', { name: 'Start a draft in chat' });
    for (const width of [1280, 820, 375]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/settings#ai-assistants');
      await expect(copy).toBeVisible();
      const section = page.getByRole('region', { name: 'AI assistants', exact: true });
      const another = section.locator('details').filter({ hasText: 'Connect another AI assistant' });
      await expect(another.locator('summary').first()).toBeVisible();
      await expect(another).not.toHaveAttribute('open');
      await section.scrollIntoViewIfNeeded();
      await expect(request).toHaveValue(/Save one draft.*Don’t schedule or post\./);
      await copy.press('Enter');
      await expect(page.locator('html')).toHaveAttribute('data-copied', await request.inputValue());
      await expect(page.getByText('Copied. Paste it in your chat.')).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const idea = section.getByLabel('Your idea (optional)');
      await idea.fill('Sunday hours start this week.');
      await expect(request).toHaveValue(/Sunday hours start this week/);
      await expect(request).toHaveValue(/Leave the accounts unselected/);
      await expect(page.getByText('Copied. Paste it in your chat.')).toHaveCount(0);
      await copy.press('Enter');
      await expect(page.locator('html')).toHaveAttribute('data-copied', await request.inputValue());
      await section.screenshot({ path: info.outputPath(`connected-settings-${width}.png`), animations: 'disabled' });
      await page.getByRole('link', { name: 'Open Approvals' }).click();
      await expect(page).toHaveURL(/\/approvals$/);
      await expect(copy).toBeVisible();
      await expect(page.getByRole('link', { name: 'Manage assistant access' })).toHaveAttribute('href', '/settings#ai-assistants');
      await expect(page.getByRole('link', { name: 'New post' })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`connected-approvals-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => { throw Error('Unavailable'); } }));
    await copy.click();
    await expect(request).toBeFocused();
    await expect(page.getByText('Copy the selected request and paste it into your connected AI assistant.')).toBeVisible();
    const account = sql('select id from accounts order by created_at limit 1');
    const title = 'Sunday library hours';
    const id = sql(`insert into drafts (account_id, title, assistant_id) values ('${account}', '${title}', '${ASSISTANT}') returning id`).split('\n')[0]!;
    ids.set(title, id);
    sql(`insert into draft_texts (draft_id, text) values ('${id}', 'Planning a weekend visit? Starting this week, the library opens on Sundays at 10 am.')`);
    const linkedin = 'Make time for a good book. Sunday activities at our library begin this week at 10 am.';
    const bluesky = 'More reading time! The library now opens Sundays at 10 am.';
    sql(`insert into draft_versions (draft_id, network, text) values
      ('${id}', 'linkedin', '${linkedin}'), ('${id}', 'bluesky', '${bluesky}')`);
    const ideaInProgress = page.getByLabel('Your idea (optional)');
    await ideaInProgress.fill('An unrelated announcement');
    await page.getByText('Brand voice (optional)', { exact: true }).click();
    const sample = page.getByLabel('Writing sample');
    await sample.fill('Come join us on Sunday.');
    // When the session ends, the user may sign back into the same account in another tab.
    await page.route('**/api/assistants', route => route.fulfill({ status: 401, json: {} }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const dialog = page.getByRole('dialog', { name: 'Sign in again' });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(dialog).toHaveCount(0);
    await expect(sample).toHaveValue('Come join us on Sunday.');
    const reviewDrafts = page.getByRole('button', { name: 'Review drafts', exact: true });
    await expect(reviewDrafts).toBeVisible();
    await expect(ideaInProgress).toHaveValue('An unrelated announcement');
    await reviewDrafts.click();
    await expect(row(page, title)).toBeVisible();
    await expect(copy).toHaveCount(0);
    for (const width of [1280, 820, 375]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/approvals?draft=' + id);
      await expect(page.locator('#approval-' + id)).toBeFocused();
      const review = row(page, title);
      await expect(review).toBeInViewport();
      for (const [network, words] of [['LinkedIn', linkedin], ['Bluesky', bluesky]] as const) {
        await expect(review.getByText(`${network} version`, { exact: true })).toBeVisible();
        await expect(review.getByText(words, { exact: true })).toBeVisible();
      }
      await showAll(page, title).click();
      for (const [network, words] of [['LinkedIn', linkedin], ['Bluesky', bluesky]] as const) {
        await expect(review.getByText(`${network} version`, { exact: true })).toBeVisible();
        await expect(review.getByText(words, { exact: true })).toBeVisible();
      }
      await expect(review.getByRole('tablist')).toHaveCount(0);
      await expect(review.getByRole('link', { name: /^Choose account\b/ })).toBeVisible();
      await review.getByRole('button', { name: `Show less: ${title}` }).click();
      await page.screenshot({ path: info.outputPath(`review-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    // The first draft has neither an account nor a posting time. Both choices are reachable without opening Show all.
    await expect(group(page, 'needs').filter({ hasText: title })).toHaveCount(1);
    await expect(row(page, title).getByRole('link', { name: /^Choose account\b/ })).toHaveAttribute('href', `/drafts/${id}?from=approvals&step=accounts`);
    await expect(row(page, title).getByRole('button', { name: /^Set posting time\b/ })).toBeVisible();
    await expect(approveAll(page)).toHaveCount(0);
    expect(postsOf(title)).toBe(0);
    sql(`update drafts set deleted_at = now() where id = '${id}'`);
    await page.reload();
    const warning = 'That draft is no longer in this list. Check Write for its current status.';
    await expect(message(page).getByText(warning, { exact: true })).toBeVisible();
    await expect(page.locator('#messages-alert')).toHaveText(warning);
  });

  test('deleting a newly arrived draft clears the previous batch confirmation', async ({ page }) => {
    const account = sql('select id from accounts order by created_at limit 1');
    const existing = [...ids.values()].map((id) => `'${id}'`).join(', ');
    sql(`update drafts set deleted_at = now() where id in (${existing})`);
    const arrive = (title: string) => {
      const id = sql(`insert into drafts (account_id, title, assistant_id, proposed_publish_at) values ('${account}', '${title}', '${ASSISTANT}', now() + interval '1 day') returning id`).split('\n')[0]!;
      ids.set(title, id);
      sql(`insert into draft_texts (draft_id, text) values ('${id}', 'One new update.')`);
      sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${id}', '${SKY}')`);
    };
    arrive('First batch');
    await page.goto('/approvals');
    await expect(approveAll(page)).toHaveText('Approve & schedule 1');
    await approveAll(page).click();
    await expect(page.getByText('You approved every draft. They are in Scheduled.')).toBeVisible();

    arrive('Next batch');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(row(page, 'Next batch')).toBeVisible();
    await deleteRow(page, 'Next batch');
    await expect(page.getByText('No drafts to review')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy request' })).toBeVisible();
    await expect(page.getByText('You approved every draft. They are in Scheduled.')).toHaveCount(0);
    expect(postsOf('Next batch')).toBe(0);
  });

  test('Settings shows a new connection on return and offers a recheck if the lookup fails', async ({ page }) => {
    const connected = {
      id: ASSISTANT, name: 'Claude', address: 'claude.ai', canPost: true, canReadSavedContent: false,
      socialAccountIds: [], connectedAt: new Date().toISOString(), lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
    };
    let current: typeof connected[] = [];
    let failed = false;
    let emailBeforePosts = true;
    await page.route('**/api/me', async (route) => {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      await route.fulfill({ response, json: { ...(await response.json()), assistantPostEmails: emailBeforePosts } });
    });
    const writes: string[] = [];
    await page.route('**/api/assistants', (route) => {
      if (route.request().method() !== 'GET') writes.push(route.request().method());
      return failed ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: current });
    });
    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto('/settings#ai-assistants');
    const section = page.getByRole('region', { name: 'AI assistants', exact: true });
    const copy = section.getByRole('button', { name: 'Copy request' });
    await expect(section.getByRole('group', { name: 'Which assistant do you use?' })).toBeVisible();
    await expect(copy).toHaveCount(0);

    current = [connected];
    emailBeforePosts = false; // The account setting changed during consent in the other tab.
    // The grant becomes visible when the provider has collected its sign-in. A separate tool invocation has not happened.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(copy).toBeVisible();
    await expect(section.getByText('Claude is connected', { exact: true })).toBeVisible();
    const emails = section.getByRole('switch', { name: 'Email me before an AI assistant posts' });
    await expect(emails).toBeVisible();
    await expect(emails).not.toBeChecked();
    await expect(section.getByText('Not used yet', { exact: false }).filter({ visible: true })).toBeVisible();
    await expect(section.locator('details').filter({ hasText: 'Connect another AI assistant' })).not.toHaveAttribute('open');

    failed = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(section.getByText('The connections shown may have changed.', { exact: false })).toBeVisible();
    await expect(copy).toBeVisible();
    failed = false;
    current = [];
    await section.getByRole('button', { name: 'Check connections' }).click();
    await expect(section.getByRole('group', { name: 'Which assistant do you use?' })).toBeVisible();
    await expect(copy).toHaveCount(0);
    await expect(section.getByText('Claude is connected', { exact: true })).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('empty Approvals discovers a grant on return even when an earlier lookup is still waiting', async ({ page }) => {
    const connected = {
      id: ASSISTANT, name: 'Claude', address: 'claude.ai', canPost: false,
      socialAccountIds: [], connectedAt: new Date().toISOString(), lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
    };
    let current: typeof connected[] = [];
    let holdNext = false;
    let held = false;
    let released = false;
    let release = () => {};
    const oldReply = new Promise<void>((resolve) => { release = resolve; });
    await page.route(url => url.pathname === '/api/approvals', (route) => route.fulfill({ json: { drafts: [], total: 0 } }));
    await page.route('**/api/assistants', async (route) => {
      const snapshot = [...current];
      if (holdNext) {
        holdNext = false;
        held = true;
        await oldReply;
        await route.fulfill({ json: snapshot });
        released = true;
        return;
      }
      await route.fulfill({ json: snapshot });
    });
    try {
      await page.goto('/approvals');
      const copy = page.getByRole('button', { name: 'Copy request' });
      const connect = page.getByRole('link', { name: 'Connect an AI assistant' });
      await expect(connect).toBeVisible();
      holdNext = true;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => held, { timeout: 10_000 }).toBe(true);
      current = [connected];
      // Another return or the bounded follow-up can finish while the older response is waiting.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(copy).toBeVisible();
      await expect(page.getByText('Ask Claude to draft a post, then review it here.')).toBeVisible();
      release();
      await expect.poll(() => released).toBe(true);
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(copy).toBeVisible();
      await expect(connect).toHaveCount(0);
    } finally {
      release();
    }
  });

  test('a temporary connection lookup failure keeps an unsent assistant request', async ({ page }) => {
    const connected = {
      id: ASSISTANT, name: 'Claude', address: 'claude.ai', canPost: false, canReadSavedContent: false,
      socialAccountIds: [], connectedAt: new Date().toISOString(), lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
    };
    let failed = false;
    await page.route(url => url.pathname === '/api/approvals', (route) => route.fulfill({ json: { drafts: [], total: 0 } }));
    await page.route('**/api/assistants', (route) => failed ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: [connected] }));
    await page.goto('/approvals');
    const idea = page.getByLabel('Your idea (optional)');
    const request = page.getByRole('textbox', { name: 'Start a draft in chat' });
    await idea.fill('The library opens on Sundays.');
    await page.getByText('Brand voice (optional)', { exact: true }).click();
    const sample = page.getByLabel('Writing sample');
    await sample.fill('A warm welcome awaits.');
    const original = await request.inputValue();
    failed = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const warning = page.getByText('The connections shown may have changed.', { exact: false });
    await expect(warning).toBeVisible();
    await expect(idea).toHaveValue('The library opens on Sundays.');
    await expect(sample).toHaveValue('A warm welcome awaits.');
    await expect(request).toHaveValue(original);
    failed = false;
    await page.getByRole('button', { name: 'Check connections', exact: true }).click();
    await expect(warning).toHaveCount(0);
    await expect(request).toHaveValue(original);
  });

  test('with no assistants connected, the primary action opens the AI assistants settings section', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route(url => url.pathname === '/api/approvals', (route) => route.fulfill({ json: { drafts: [], total: 0 } }));
    await page.route('**/api/assistants', (route) => route.fulfill({ json: [] }));

    await page.goto('/approvals');
    const connect = page.getByRole('link', { name: 'Connect an AI assistant', exact: true });
    await expect(connect).toHaveCSS('background-color', 'rgb(255, 79, 0)');
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0);
    await connect.press('Enter');
    await expect(page).toHaveURL(/\/settings#ai-assistants$/);
    await expect(page.locator('#ai-assistants')).toBeInViewport();
    await expect(page.getByRole('group', { name: 'Which assistant do you use?' })).toBeInViewport();
  });

  test('a failed assistant lookup offers a quiet route to check connections', async ({ page }) => {
    await page.route(url => url.pathname === '/api/approvals', (route) => route.fulfill({ json: { drafts: [], total: 0 } }));
    await page.route('**/api/assistants', (route) => route.fulfill({ status: 503, json: {} }));

    await page.goto('/approvals');
    const connections = page.getByRole('link', { name: 'Check connections', exact: true });
    await expect(connections).toBeVisible();
    await expect(connections).not.toHaveCSS('background-color', 'rgb(255, 79, 0)');
    await expect(page.getByRole('link', { name: 'Connect an AI assistant', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toHaveCount(0);
    await connections.press('Enter');
    await expect(page).toHaveURL(/\/settings#ai-assistants$/);
    await expect(page.locator('#ai-assistants')).toBeInViewport();
  });
});
