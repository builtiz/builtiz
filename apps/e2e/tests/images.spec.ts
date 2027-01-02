import { execFileSync } from 'node:child_process';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { waitForRequestWindow } from './shared-request-window.ts';

test.beforeEach(async ({}, info) => waitForRequestWindow(info));


/**
 * A post's images, the way a person adds and arranges them (docs/slice-recipe.md: the main paths of a slice are
 * walked in a browser). Files go through the real path: the file chooser, the signed upload to storage's stand-in,
 * the worker's check, the draft's save. Nothing here is scheduled or posted: the check before Schedule is opened and never confirmed.
 */

function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

/** A real PNG of one colour, made here so the tests carry no picture files. */
function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0).map((_, index) => [r, g, b][index % 3]!)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const file = (name: string, colour: [number, number, number]) => ({ name, mimeType: 'image/png', buffer: png(64, 48, colour) });
const RED = file('red.png', [200, 40, 40]);
const GREEN = file('green.png', [40, 160, 80]);
const BLUE = file('blue.png', [40, 80, 200]);

const SKY = '33333333-3333-4333-8333-333333333333';

/** Picks files the way a person does: the button, then the browser's own file chooser. */
async function addImages(page: Page, files: Array<ReturnType<typeof file>>) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('toolbar', { name: 'Add to the words' }).getByRole('button', { name: 'Add image' }).click();
  await (await chooser).setFiles(files);
}
const tiles = (page: Page) => page.getByRole('group', { name: 'Images' }).getByRole('button', { name: /^Image \d+ of \d+/ });
/** A new draft starts on the one connected account when there is exactly one (16 Dec), as here. */
async function newPostOnBluesky(page: Page) {
  await page.goto('/drafts/new');
  await expect(page.getByRole('button', { name: 'Bluesky, @pictures.bsky.social' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose where this posts' })).toHaveCount(0);
}
const names = async (page: Page) => (await tiles(page).evaluateAll((all) => all.map((one) => one.getAttribute('aria-label') ?? ''))) as string[];

test.describe('images on a post', () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:imagespost1', 'pictures.bsky.social', 'Pictures')`);
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${SKY}'`);
    sql(`delete from drafts where id in (select draft_id from draft_social_accounts where social_account_id = '${SKY}')`);
    sql(`delete from social_accounts where id = '${SKY}'`);
  });

  test('added with the file chooser, described in one go with Enter, moved with the keyboard, removed with Undo, and kept after a reload', async ({ page }) => {
    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('Three colours.');
    await addImages(page, [RED, GREEN, BLUE]);
    // Each file is uploaded, checked by the worker and put on the draft, in the order picked.
    await expect(tiles(page)).toHaveCount(3, { timeout: 30_000 });
    expect(await names(page)).toEqual(['Image 1 of 3, no description', 'Image 2 of 3, no description', 'Image 3 of 3, no description']);
    await expect(page.locator('[data-strip-said]')).toHaveText('blue.png added, image 3 of 3');

    // Describe all three: press the first, then type, Enter, type, Enter, type, Enter.
    await tiles(page).first().click();
    const sheet = page.getByRole('dialog', { name: 'Image 1 of 3' });
    await expect(sheet.getByLabel('Description')).toBeFocused();
    await page.keyboard.type('A red card');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Image 2 of 3' }).getByLabel('Description')).toBeFocused();
    await page.keyboard.type('A green card');
    await page.keyboard.press('Enter');
    await page.keyboard.type('A blue card');
    await page.keyboard.press('Enter');
    // The last Enter closes the sheet, and the keyboard is back on that image's tile.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tiles(page).nth(2)).toBeFocused();
    expect(await names(page)).toEqual(['Image 1 of 3, described: A red card', 'Image 2 of 3, described: A green card', 'Image 3 of 3, described: A blue card']);

    // Move the third image to the front with Space and the arrows; Space on a tile never opens it.
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Space');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('[data-strip-said]')).toHaveText('Image 3 moved to place 1 of 3');
    expect(await names(page)).toEqual(['Image 1 of 3, described: A blue card', 'Image 2 of 3, described: A red card', 'Image 3 of 3, described: A green card']);
    await expect(tiles(page).first()).toBeFocused();

    // Escape puts a picked-up image back where it was.
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    expect((await names(page))[0]).toBe('Image 1 of 3, described: A blue card');

    // Delete removes it at once; Undo puts it back in its place with its description.
    await page.keyboard.press('Delete');
    await expect(tiles(page)).toHaveCount(2);
    await page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: 'Undo' }).click();
    await expect(tiles(page)).toHaveCount(3);
    expect(await names(page)).toEqual(['Image 1 of 3, described: A blue card', 'Image 2 of 3, described: A red card', 'Image 3 of 3, described: A green card']);

    // Saved: a reload shows the same images, order and descriptions, each read through the app's own address.
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(tiles(page)).toHaveCount(3);
    expect(await names(page)).toEqual(['Image 1 of 3, described: A blue card', 'Image 2 of 3, described: A red card', 'Image 3 of 3, described: A green card']);
    const loaded = await tiles(page).first().locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && new URL(img.src).origin === location.origin);
    expect(loaded).toBe(true);
  });

  test('a new draft with no set kept in this browser starts on the one connected account; with it unchosen, the button says to choose where it posts (16 Dec)', async ({ page }) => {
    await newPostOnBluesky(page);
    await page.getByRole('button', { name: 'Bluesky, @pictures.bsky.social' }).click();
    await expect(page.getByRole('button', { name: 'Choose where this posts' })).toBeVisible();
  });

  test('a post of one image and no words: the draft is made by the image, kept after a reload, and Schedule is offered', async ({ page }) => {
    await newPostOnBluesky(page);
    await addImages(page, [BLUE]);
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    // The image made the draft: it has its own address now, and a reload shows it.
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}/);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(tiles(page)).toHaveCount(1);
    await expect(page.getByRole('textbox', { name: 'Text' })).toHaveText('');
    // No words is no reason to refuse: the check before Schedule opens.
    await page.getByRole('button', { name: /Schedule on Bluesky/ }).click();
    await expect(page.getByRole('dialog', { name: /Schedule on Bluesky\?/ })).toBeVisible();
  });

  test('a file that is not an image is said in a sentence and never put on the post', async ({ page }) => {
    await page.goto('/drafts/new');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('toolbar', { name: 'Add to the words' }).getByRole('button', { name: 'Add image' }).click();
    // Named and typed as a PNG, but its bytes are not one: Builtiz checks the file itself.
    await (await chooser).setFiles([{ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('These are words, not a picture.') }]);
    const refusal = "Builtiz can't open notes.png as an image. Export it as a JPEG and add it again.";
    // Shown under the words, and said once to a screen reader.
    const row = page.locator('[data-media-strip]').getByText(refusal, { exact: true });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-strip-said]')).toHaveText(`notes.png was not added. ${refusal}`);
    await expect(tiles(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove notes.png' }).click();
    await expect(row).toHaveCount(0);
  });

  test('an upload under way is a group a screen reader can enter, its Stop adding is a button, and the keyboard is never dropped on the page', async ({ page }) => {
    await page.goto('/drafts/new');
    await addImages(page, [RED, GREEN]);
    await expect(tiles(page)).toHaveCount(2, { timeout: 30_000 });

    // The × by pointer: the keyboard goes to the image now in its place, never to the page.
    await page.getByRole('button', { name: 'Remove image 1' }).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first()).toBeFocused();

    // Hold the file on its way to storage, so the upload stays under way.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`${E2E.storageUrl}/**`, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      await held;
      await route.abort();
    });
    await addImages(page, [BLUE]);
    const uploading = page.getByRole('group', { name: 'blue.png, uploading' });
    await expect(uploading).toBeVisible({ timeout: 15_000 });
    const stop = uploading.getByRole('button', { name: 'Stop adding blue.png' });
    await expect(stop).toBeVisible();
    // By keyboard: the button takes Enter, the upload goes, and the keyboard lands on the strip.
    await stop.focus();
    await page.keyboard.press('Enter');
    await expect(uploading).toHaveCount(0);
    // Moved on the next frame: to Add image, while the post has room for more.
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement?.closest('[data-media-strip]') != null)).toBe(true);
    await expect(page.getByRole('group', { name: 'Images' }).getByRole('button', { name: 'Add image' })).toBeFocused();
    release();
    await expect(tiles(page)).toHaveCount(1);
  });

  test('before Schedule: the preview shows the images, and the check says which have no description, with the way to add one', async ({ page }) => {
    await newPostOnBluesky(page);
    await page.getByRole('textbox', { name: 'Text' }).fill('Two colours for Bluesky.');
    await addImages(page, [RED, GREEN]);
    await expect(tiles(page)).toHaveCount(2, { timeout: 30_000 });
    // Where it goes: the one connected account is chosen for a new post.
    await expect(page.getByRole('article', { name: 'Bluesky preview' }).locator('[data-preview-images] img')).toHaveCount(2);

    // The check opens and is never confirmed: nothing is scheduled, so nothing can post during the tests.
    await page.getByRole('button', { name: /Schedule on Bluesky/ }).click();
    const check = page.getByRole('dialog', { name: /Schedule on Bluesky\?/ });
    await expect(check.locator('[data-check-images]')).toContainText('2 images have no description');
    // "Add" opens the first of them, to describe it.
    await check.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('dialog', { name: 'Image 1 of 2' }).getByLabel('Description')).toBeFocused();
    await page.keyboard.type('A red card');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

/**
 * A file on its way must never be lost, and never left out of a post without a word: Schedule waits for it, leaving
 * the composer does not stop it, and a connection that goes and comes back sends it by itself.
 */
test.describe('a file still uploading', () => {
  test.beforeAll(() => {
    const account = sql('select id from accounts order by created_at limit 1');
    sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name) values ('${SKY}', '${account}', 'bluesky', 'did:plc:imagespost1', 'pictures.bsky.social', 'Pictures')`);
  });
  test.afterAll(() => {
    sql(`delete from posts where social_account_id = '${SKY}'`);
    sql(`delete from drafts where id in (select draft_id from draft_social_accounts where social_account_id = '${SKY}')`);
    sql(`delete from social_accounts where id = '${SKY}'`);
  });

  /** Holds every file on its way to storage until `release` is called, then lets it arrive. */
  async function holdUploads(page: Page): Promise<() => void> {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`${E2E.storageUrl}/**`, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      await held;
      await route.continue();
    });
    return release;
  }
  const uploading = (page: Page) => page.getByRole('group', { name: 'blue.png, uploading' });
  const draftAddress = /\/drafts\/[0-9a-f-]{36}/;

  test('Schedule waits: its button says to wait for the file, a press schedules nothing, and it is offered once the file is on the post', async ({ page }) => {
    await newPostOnBluesky(page);
    await page.getByRole('textbox', { name: 'Text' }).fill('One picture, on its way.');
    await expect(page.getByRole('button', { name: /Schedule on Bluesky/ })).toBeVisible();
    const release = await holdUploads(page);
    await addImages(page, [BLUE]);
    await expect(uploading(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Wait for 1 file to finish uploading.').first()).toBeVisible();
    // The button is marked off, and a press that reaches it anyway (the keyboard, then a pointer) opens no check
    // and makes no post.
    const blocked = page.locator('button[aria-disabled="true"]').filter({ hasText: /Schedule/ }).first();
    await expect(blocked).toBeVisible();
    await blocked.focus();
    await page.keyboard.press('Enter');
    await blocked.click({ force: true });
    await expect(page.getByRole('dialog', { name: /Schedule on Bluesky\?/ })).toHaveCount(0);
    expect(sql(`select count(*) from posts where social_account_id = '${SKY}'`)).toBe('0');
    release();
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByText('Wait for 1 file to finish uploading.')).toHaveCount(0);
    await page.getByRole('button', { name: /Schedule on Bluesky/ }).click();
    await expect(page.getByRole('dialog', { name: /Schedule on Bluesky\?/ })).toBeVisible();
  });

  test('leaving the composer does not stop it: the person is told, the file joins the draft, and the draft holds it when opened', async ({ page }) => {
    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('Leaving while it uploads.');
    await expect(page).toHaveURL(draftAddress);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const address = page.url();
    const release = await holdUploads(page);
    await addImages(page, [BLUE]);
    await expect(uploading(page)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Social accounts' }).click();
    await expect(page).toHaveURL(/\/social-accounts/);
    await expect(page.getByRole('region', { name: 'Messages' }).getByText('1 file is still uploading. Builtiz adds it to your draft when it is ready.')).toBeVisible();
    release();
    await expect(page.getByRole('region', { name: 'Messages' }).getByText('blue.png was added to your draft.')).toBeVisible({ timeout: 30_000 });
    // Saved by then, not only shown: a whole new load of the draft has the image.
    await page.goto(address);
    await expect(tiles(page)).toHaveCount(1);
    await expect(page.getByRole('textbox', { name: 'Text' })).toHaveText('Leaving while it uploads.');
  });

  test('the draft opened again shows the upload again, and the file lands there once', async ({ page }) => {
    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('Back before it lands.');
    await expect(page).toHaveURL(draftAddress);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const release = await holdUploads(page);
    await addImages(page, [BLUE]);
    await expect(uploading(page)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Social accounts' }).click();
    await expect(page).toHaveURL(/\/social-accounts/);
    await page.goBack();
    await expect(page).toHaveURL(draftAddress);
    await expect(uploading(page)).toBeVisible();
    release();
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(tiles(page)).toHaveCount(1);
  });

  test('closing or reloading the tab asks first while a file is under way, and not once it is on the post', async ({ page }) => {
    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('Do not close yet.');
    await expect(page).toHaveURL(draftAddress);
    const release = await holdUploads(page);
    await addImages(page, [BLUE]);
    await expect(uploading(page)).toBeVisible({ timeout: 15_000 });
    const asked: string[] = [];
    page.on('dialog', (dialog) => asked.push(dialog.type()));
    // A reload, as the person's own key would start it: the browser asks, and "stay" keeps the upload going.
    const question = page.waitForEvent('dialog');
    await page.evaluate(() => void setTimeout(() => window.location.reload(), 0));
    const dialog = await question;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await expect(uploading(page)).toBeVisible();
    release();
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    expect(asked).toEqual(['beforeunload']);
    await expect(tiles(page)).toHaveCount(1);
  });

  test('a connection that goes mid-upload: the file waits, says so, and is sent by itself when the connection is back', async ({ page, context }) => {
    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('The train went into a tunnel.');
    await expect(page).toHaveURL(draftAddress);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    let cut = false;
    await page.route(`${E2E.storageUrl}/**`, async (route) => {
      if (route.request().method() !== 'PUT' || cut) return route.continue();
      cut = true;
      await context.setOffline(true);
      await route.abort('internetdisconnected');
    });
    await addImages(page, [BLUE]);
    await expect(page.getByRole('group', { name: 'blue.png, waiting to upload' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('group', { name: 'blue.png, waiting to upload' }).getByText('Waiting…')).toBeVisible();
    await context.setOffline(false);
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
  });

  test('a tile is drawn from the small copy, never the stored file', async ({ page }) => {
    await page.goto('/drafts/new');
    await addImages(page, [RED]);
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const asked: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/media\/[0-9a-f-]{36}\/(file|small)/.test(request.url())) asked.push(new URL(request.url()).pathname.split('/').pop()!);
    });
    await page.reload();
    await expect(tiles(page)).toHaveCount(1);
    await expect(tiles(page).first().locator('img')).toHaveAttribute('src', /\/api\/media\/[0-9a-f-]{36}\/small$/);
    // The picture is on screen and came from the small copy (a browser may answer it from its own memory, with no
    // request at all); the stored file is never asked for.
    await expect.poll(() => tiles(page).first().locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(asked).not.toContain('file');
  });
});

test.describe('images on a phone', () => {
  // A finger, not a mouse: the × has a larger press area there, and it must never reach the tile's middle.
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("a tap on a tile's middle opens the image from the foot of the screen, and never removes it", async ({ page }) => {
    await page.goto('/drafts/new');
    await page.locator('input[type="file"]').setInputFiles([RED]);
    await expect(tiles(page)).toHaveCount(1, { timeout: 30_000 });
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const box = (await tiles(page).first().boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('dialog', { name: 'Image 1 of 1' })).toBeVisible();
    await expect(page.getByText('Image 1 removed.')).toHaveCount(0);
    // Closed again, the image is still on the post (the open panel hides the strip from a screen reader).
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tiles(page)).toHaveCount(1);
    // The tile is 96 px and its × a 44 px target in the corner; a tap on the × removes the image.
    expect(Math.round(box.width)).toBe(96);
    const remove = page.getByRole('button', { name: 'Remove image 1' });
    const corner = (await remove.boundingBox())!;
    expect([Math.round(corner.width), Math.round(corner.height)]).toEqual([44, 44]);
    await page.touchscreen.tap(corner.x + corner.width - 10, corner.y + 10);
    await expect(tiles(page)).toHaveCount(0);
  });
});

