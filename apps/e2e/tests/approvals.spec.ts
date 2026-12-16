import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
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

const rows = (page: Page) => page.locator('ul[aria-label="Drafts that wait for your approval"] > li');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const menuCount = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }).locator('[data-slot="menu-count"]');
const message = (page: Page) => page.locator('[data-sonner-toast]').last();
const postsOf = (title: string) => Number(sql(`select count(*) from posts where draft_id = '${ids.get(title)}' and status <> 'canceled'`));

test.describe('Approvals', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into auth_oauth_clients (id, client_id, name, redirect_addresses, token_auth_method, grant_types, response_types) values ('${CLIENT}', 'e2e-approvals.example', 'Approvals test assistant', array['https://e2e-approvals.example/callback'], 'none', array['authorization_code'], array['code'])`);
    sql(`insert into assistants (id, account_id, user_id, client_id, name, client_address, can_post) select '${ASSISTANT}', '${account}', u.id, 'e2e-approvals.example', 'Claude', 'e2e-approvals.example', true from auth_users u order by u.created_at limit 1`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:e2eapprovals', 'ada.bsky.social', 'Ada')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${GRAM}', '${account}', 'instagram', 'e2e-approvals-instagram', 'ada.builds', 'Ada Builds')`);
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${TUBE}', '${account}', 'youtube', 'UCe2eapprovalschannel1', 'ada-ships', 'Ada ships')`);
    sql(`insert into media (id, account_id, kind, content_type, bytes, width, height, duration_ms, storage_key, etag, received_at, uploaded_at) values ('${VIDEO}', '${account}', 'video', 'video/mp4', 4000000, 1080, 1920, 30000, 'e2e/approvals.mp4', 'e2e', now(), now())`);
    // Oldest first, as the screen lists them: each a second after the one before.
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
    await page.goto('/');
    // On Write, before Approvals is opened: the count is there, beside the place.
    await expect(menuCount(page)).toHaveText('6');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }).click();
    await expect(rows(page)).toHaveCount(6);
    await expect(page.getByText('6 wait', { exact: true })).toBeVisible();

    // Instagram with no image or video: said under the row, with what to do. A row that can go says nothing.
    await expect(row(page, NO_PICTURE).locator('[data-row-needs]')).toHaveText('Instagram needs a video or images.Press Edit to change it.');
    await expect(row(page, PLAIN).locator('[data-row-needs]')).toHaveCount(0);

    // YouTube: its choices show on the row that posts to a YouTube channel, with what is still missing.
    const youtube = row(page, FOR_YOUTUBE);
    await expect(youtube.getByText('On YouTube')).toBeVisible();
    await expect(youtube.getByText('Title: One minute of shipping')).toBeVisible();
    await expect(youtube.getByText('Made for kids: not answered yet')).toBeVisible();
    await expect(youtube.locator('[data-row-needs]')).toHaveText('YouTube asks whether the video is made for kids.Press Edit to change it.');
    // The same choices saved on a draft that posts to no YouTube channel: no box, and nothing asked.
    await expect(row(page, NO_CHANNEL).getByText('On YouTube')).toHaveCount(0);
    await expect(row(page, NO_CHANNEL).locator('[data-row-needs]')).toHaveCount(0);

    // Its video is drawn as a video with a play mark and its length, never as a picture.
    const files = youtube.getByRole('list', { name: '1 video' });
    await expect(files.locator('li[data-kind="video"] video')).toBeAttached();
    await expect(files.locator('img')).toHaveCount(0);
    await expect(files.getByText('0:30')).toBeVisible();
    await expect(files.getByText('Video 1, no description')).toBeAttached();

    // Four of the six can go: the button says so before the press.
    await expect(page.getByRole('button', { name: 'Approve 4', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('approvals-wide.png'), fullPage: true });
  });

  test('one row is approved alone with the keyboard, and its Undo brings it back', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(6);
    await row(page, ALONE).getByRole('button', { name: `Approve: ${ALONE}` }).focus();
    await page.keyboard.press('Enter');
    await expect(message(page)).toContainText('Scheduled 1 post.');
    await expect(row(page, ALONE)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    expect(postsOf(ALONE)).toBe(1);
    // The row the keyboard was in is gone: it is on the list's heading, never lost on the page.
    await expect(page.locator('section[aria-label="Drafts from your AI assistants"] [tabindex="-1"]').first()).toBeFocused();

    // While that Undo shows, a press on a row that cannot go keeps the Undo and takes the keyboard to the row's reason.
    await row(page, NO_PICTURE).getByRole('button', { name: `Approve: ${NO_PICTURE}` }).click();
    await expect(row(page, NO_PICTURE).locator('[data-row-needs]')).toBeFocused();
    await expect(message(page).getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(postsOf(NO_PICTURE)).toBe(0);

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(message(page)).toContainText('Moved 1 post back. It waits here again.');
    await expect(row(page, ALONE)).toHaveCount(1);
    await expect(menuCount(page)).toHaveText('6');
    expect(postsOf(ALONE)).toBe(0);

    // A row a network still needs something for: Approve on it says why and schedules nothing.
    await row(page, NO_PICTURE).getByRole('button', { name: `Approve: ${NO_PICTURE}` }).click();
    await expect(message(page)).toContainText('This draft needs a change first. Its reason is under it. Nothing was scheduled.');
    expect(postsOf(NO_PICTURE)).toBe(0);
  });

  test('one row is deleted at once, and its Undo brings it back to the list and the count', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(6);
    await row(page, TO_DELETE).getByRole('button', { name: `Delete: ${TO_DELETE}` }).click();
    await expect(message(page)).toContainText('Draft deleted.');
    await expect(row(page, TO_DELETE)).toHaveCount(0);
    await expect(menuCount(page)).toHaveText('5');
    expect(sql(`select deleted_at is not null from drafts where id = '${ids.get(TO_DELETE)}'`)).toBe('t');

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(row(page, TO_DELETE)).toHaveCount(1);
    await expect(menuCount(page)).toHaveText('6');
    expect(sql(`select deleted_at is null from drafts where id = '${ids.get(TO_DELETE)}'`)).toBe('t');

    // Deleted for good this time: Approve all below never sees it.
    await row(page, TO_DELETE).getByRole('button', { name: `Delete: ${TO_DELETE}` }).click();
    await expect(row(page, TO_DELETE)).toHaveCount(0);
    await expect(menuCount(page)).toHaveText('5');
  });

  test('Approve all leaves out the rows a network still needs something for, names them, and its Undo moves the batch back', async ({ page }, info) => {
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(5);
    await page.getByRole('button', { name: 'Approve 3', exact: true }).click();
    await expect(message(page)).toContainText(`Scheduled 3 posts. Left out: "${NO_PICTURE}" and "${FOR_YOUTUBE}". What each needs is under it.`);
    // The two left out stay, each with its reason; nothing was scheduled for them.
    await expect(rows(page)).toHaveCount(2);
    await expect(row(page, NO_PICTURE).locator('[data-row-needs]')).toContainText('Instagram needs a video or images.');
    await expect(row(page, FOR_YOUTUBE).locator('[data-row-needs]')).toContainText('YouTube asks whether the video is made for kids.');
    await expect(menuCount(page)).toHaveText('2');
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) expect(postsOf(title)).toBe(1);
    for (const title of [NO_PICTURE, FOR_YOUTUBE]) expect(postsOf(title)).toBe(0);
    // Nothing left that can go: the button is quiet, and a press says why without taking the Undo away.
    await expect(page.getByRole('button', { name: 'Approve all', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('approvals-left-out.png'), fullPage: true });

    await message(page).getByRole('button', { name: 'Undo' }).click();
    await expect(message(page)).toContainText('Moved 3 posts back. They wait here again.');
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    for (const title of [PLAIN, NO_CHANNEL, ALONE]) expect(postsOf(title)).toBe(0);
  });

  test('on a phone nothing runs past the edge, and the menu still shows its count', async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/approvals');
    await expect(rows(page)).toHaveCount(5);
    await expect(menuCount(page)).toHaveText('5');
    await expect(menuCount(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Every button of a row is whole on the screen.
    for (const name of ['Approve', 'Change time', 'Edit', 'Skip', 'Delete']) {
      const box = await row(page, NO_PICTURE).getByRole(name === 'Edit' ? 'link' : 'button', { name: `${name}: ${NO_PICTURE}` }).boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
    }
    // The two lines of buttons sit as close as two buttons do: one gap, not two.
    const edit = await row(page, NO_PICTURE).getByRole('link', { name: `Edit: ${NO_PICTURE}` }).boundingBox();
    const skip = await row(page, NO_PICTURE).getByRole('button', { name: `Skip: ${NO_PICTURE}` }).boundingBox();
    expect(Math.round(skip!.y - (edit!.y + edit!.height))).toBe(8);
    await page.screenshot({ path: info.outputPath('approvals-narrow.png'), fullPage: true });
  });

  test('a draft written while the list is open is announced, and joins only when the person asks for it', async ({ page }) => {
    await page.goto('/approvals');
    await expect(rows(page).first()).toBeVisible();
    const before = await rows(page).count();
    const button = await page.locator('[data-approve-bar] button').first().textContent();
    const account = sql('select id from accounts order by created_at limit 1');
    const id = sql(`insert into drafts (account_id, title, assistant_id, proposed_publish_at) values ('${account}', '${ARRIVES}', '${ASSISTANT}', now() + interval '1 day') returning id`).split('\n')[0]!;
    ids.set(ARRIVES, id);
    sql(`insert into draft_texts (draft_id, text) values ('${id}', 'Written while the list was open.')`);
    sql(`insert into draft_social_accounts (draft_id, social_account_id) values ('${id}', '${SKY}')`);
    // The person comes back to the window: the menu reads its count again.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(menuCount(page)).toHaveText(String(before + 1));
    await expect(page.locator('[data-list-behind]')).toContainText('The drafts that wait have changed since this list was read.');
    // Nothing joined the list by itself: Approve all still names what the person has read.
    await expect(rows(page)).toHaveCount(before);
    await expect(row(page, ARRIVES)).toHaveCount(0);
    await expect(page.locator('[data-approve-bar] button').first()).toHaveText(button ?? '');
    await page.getByRole('button', { name: 'Show the newest list' }).click();
    await expect(row(page, ARRIVES)).toHaveCount(1);
    await expect(rows(page)).toHaveCount(before + 1);
    await expect(page.locator('[data-list-behind]')).toHaveCount(0);
  });
});
