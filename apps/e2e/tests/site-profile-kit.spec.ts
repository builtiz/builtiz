import { readFile } from 'node:fs/promises';
import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

test('profile text stays local and never inherits the sample from a tone or network change', async ({ page, traffic }) => {
  const errors = watchErrors(page);
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const bio = editor.getByRole('textbox', { name: 'Bluesky · Bio' });
  await expect(bio).toHaveValue(/Sunday Walks/);
  await editor.getByText('Want another tone or language? Use your AI assistant').click();
  await editor.getByRole('textbox', { name: 'Tone', exact: true }).fill('friendly');
  const description = 'Juniper print workshops. Bring your sketchbook.';
  await editor.getByRole('textbox', { name: 'Your description' }).fill(description);
  const prompt = editor.getByRole('textbox', { name: 'Prompt for your assistant' });
  await expect(prompt).toHaveValue(/Juniper print/);
  await expect(prompt).not.toHaveValue(/Sunday Walks|Bring your phone/);
  await bio.fill('Juniper workshops for everyone');
  const versions = editor.getByRole('group', { name: 'Choose a version to edit' });
  await versions.getByRole('button', { name: 'LinkedIn' }).click();
  await expect(editor.getByRole('textbox', { name: 'LinkedIn · Headline' })).toHaveValue('Juniper print workshops.');
  await versions.getByRole('button', { name: 'Bluesky' }).click();
  await expect(bio).toHaveValue('Juniper workshops for everyone');
  await editor.getByRole('button', { name: 'Start over' }).click();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(bio).toHaveValue('Juniper workshops for everyone');
  expect(traffic.sent.some(request => /Juniper/.test(request.url + request.body))).toBe(false);
  expect(errors).toEqual([]);
});


test('the mounted editor keeps working when its opaque history write is denied', async ({ page }) => {
  await page.addInitScript(() => {
    // Exercise the fallback path as it runs in browsers without the optional Navigation API.
    Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
    Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: undefined });
    const replaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, title, url) => {
      if (state && typeof state === 'object' && 'builtizProfileKitEntry' in state) {
        (window as Window & { __builtizProfileWriteDenied?: boolean }).__builtizProfileWriteDenied = true;
        throw new DOMException('Denied', 'SecurityError');
      }
      replaceState(state, title, url);
    };
  });
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const description = editor.getByRole('textbox', { name: 'Your description' });
  await description.fill('Denied history writes still leave this editor usable.');
  await expect(description).toHaveValue('Denied history writes still leave this editor usable.');
  expect(await page.evaluate(
    () => (window as Window & { __builtizProfileWriteDenied?: boolean }).__builtizProfileWriteDenied,
  )).toBe(true);
  await expect(editor.getByRole('textbox', { name: 'Bluesky · Bio' })).toHaveValue(
    'Denied history writes still leave this editor usable.',
  );
});


test('a browser without navigation or randomUUID keeps the same draft through Back', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
    Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: undefined });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const description = editor.getByRole('textbox', { name: 'Your description' });
  const draft = 'A local community photo walk every Sunday.';
  await description.fill(draft);
  expect(await page.evaluate(() => window.history.state.builtizProfileKitEntry)).toMatch(/^profile:[a-f0-9]{32}$/);
  expect(await page.evaluate(() => JSON.stringify(window.history.state))).not.toContain(draft);
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  await expect(description).toHaveValue(draft);
  await expect(editor.getByRole('textbox', { name: 'Bluesky · Bio' })).toHaveValue(draft);
  expect(errors).toEqual([]);
});


test('a phone visitor returns to the same local kit without leaking it into a new visit', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const address = `${E2E.siteUrl}/tools/social-media-bio-generator`;
  await page.goto(address);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const description = editor.getByRole('textbox', { name: 'Your description' });
  const arabic = 'مرحبا بكم في جولات التصوير المجانية كل يوم أحد — 東京の友だちも歓迎します';
  const finalText = arabic + '؟';
  const longName = 'مبادرة جولات التصوير المجتمعية ذات الاسم الطويل جدًا جدًا';

  await description.fill(arabic);
  await editor.getByText('Add details (optional)', { exact: true }).click();
  await editor.getByRole('textbox', { name: 'Name or brand' }).fill(longName);
  // Navigate on the next discrete action after the final character; it must not restore a stale draft.
  await description.pressSequentially('؟');
  const entryState = await page.evaluate(() => JSON.stringify(window.history.state));
  expect(entryState).not.toContain(finalText);
  expect(entryState).not.toContain(longName);
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();

  await expect(page).toHaveURL(address);
  await expect(description).toHaveValue(finalText);
  await expect(description).toHaveCSS('direction', 'rtl');
  await expect(page.getByRole('region', { name: 'Profile preview' }).getByText(longName, { exact: true })).toBeVisible();

  // Keep Next's ordinary route entries usable in both directions before adding a same-document anchor entry.
  await page.goForward();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(description).toHaveValue(finalText);

  // The anchor reaches the bios; after a real route change, Back restores the kit even when Next normalizes the hash.
  await editor.getByRole('link', { name: 'See my bios' }).click();
  await expect(page).toHaveURL(`${address}#versions`);
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  await expect(page).toHaveURL(/\/tools\/social-media-bio-generator(?:#versions)?$/);
  await expect(description).toHaveValue(finalText);

  // A real client-side revisit creates a fresh entry, not a shared browser-session draft.
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  const menu = page.getByRole('banner').locator('details').filter({
    has: page.locator('summary').getByText('Menu', { exact: true }),
  });
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Free tools', exact: true }).click();
  await menu.getByRole('link', { name: 'Social media bio generator' }).click();
  await expect(page).toHaveURL(address);
  await expect(description).toHaveValue('');
  expect(traffic.sent.some(request => request.url.includes(encodeURIComponent(arabic)) || request.body.includes(arabic))).toBe(false);
});

test('a phone visitor can reach a bio, choose another network and reopen an edit', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const description = editor.getByRole('textbox', { name: 'Your description' });
  const bio = editor.getByRole('textbox', { name: 'Bluesky · Bio' });
  await description.fill('Alder book club.');
  await description.press('Tab');
  const shortcut = editor.getByRole('link', { name: 'See my bios' });
  await expect(shortcut).toBeFocused();
  await shortcut.press('Enter');
  await expect(editor.getByRole('heading', { name: 'Your bios' })).toBeFocused();
  await expect(bio).toBeInViewport();
  await expect(bio).toHaveValue('Alder book club.');
  const hint = editor.getByText('These bios match.', { exact: false });
  await expect(hint).toBeVisible();
  await bio.fill('Alder book club meets on Fridays.');
  await expect(hint).toHaveCount(0);

  await editor.locator('summary').filter({ hasText: 'Choose networks' }).click();
  await editor.getByRole('group', { name: 'Choose networks' }).getByRole('button', { name: 'Mastodon' }).click();
  await expect(editor.getByRole('textbox', { name: 'Mastodon · Bio' })).toHaveValue('Alder book club.');

  const saved = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save kit' }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe('profile-kit.json');
  await editor.getByRole('button', { name: 'Start over' }).click();
  await editor.getByRole('button', { name: 'Clear text and choices' }).click();
  await expect(description).toHaveValue('');
  await editor.locator('input[type=file]').setInputFiles(await file.path());
  // Wait for the file to finish parsing before checking that replacement still needs consent.
  await expect(editor.getByRole('group', { name: 'Confirm replacement' })).toContainText('Open this kit?');
  await expect(description).toHaveValue('');
  await editor.getByRole('button', { name: 'Replace' }).click();
  await expect(bio).toHaveValue('Alder book club meets on Fridays.');
  await expect(editor.getByRole('group', { name: 'Choose a version to edit' }).getByRole('button', { name: 'Mastodon' })).toBeVisible();
  expect(traffic.sent.some(request => /Alder/.test(request.url + request.body))).toBe(false);
});

test('a profile previews the selected edit and crop, then releases the picture on import or reset', async ({ page, traffic }) => {
  const errors = watchErrors(page);
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const preview = page.getByRole('region', { name: 'Profile preview' });
  const avatar = preview.getByRole('img', { name: 'Round picture preview' });
  const network = preview.getByRole('combobox', { name: 'Preview network' });
  const bio = editor.getByRole('textbox', { name: 'Bluesky · Bio' });
  await editor.getByRole('textbox', { name: 'Your description' }).fill('Evening walks.');
  await bio.fill('Meet at Rowan Pier.');
  await editor.getByRole('link', { name: 'Preview profile' }).click();
  await expect(preview).toBeInViewport();
  await expect(preview).toContainText('Meet at Rowan Pier.');
  await preview.getByRole('button', { name: 'Add your name' }).click();
  const name = editor.getByRole('textbox', { name: 'Name or brand' });
  await expect(name).toBeFocused();
  await name.fill('Rowan Walks');
  await expect(preview.getByText('Rowan Walks', { exact: true })).toBeVisible();

  // The left and right halves have different colours so a blank or stale canvas fails.
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    return canvas.toDataURL().split(',')[1]!;
  });
  async function addPicture() {
    const chooser = page.waitForEvent('filechooser');
    await preview.getByRole('button', { name: 'Add profile picture' }).click();
    await (await chooser).setFiles({ name: 'rowan-avatar.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  }
  const thumbnail = preview.locator('canvas[aria-hidden=true]');
  const centre = (target = avatar) => target.evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data));
  await addPicture();
  const position = preview.getByRole('slider', { name: 'Horizontal position' });
  await position.press('Home');
  await expect.poll(centre).toEqual([255, 0, 0, 255]);
  await position.press('End');
  await expect.poll(centre).toEqual([0, 0, 255, 255]);
  const size = preview.getByRole('combobox', { name: 'Download size in pixels' });
  await size.selectOption({ label: 'Banner · 1500 × 500' });
  await expect(preview.getByRole('img', { name: 'Banner preview' })).toBeVisible();
  await expect(avatar).toBeVisible();
  await expect.poll(centre).toEqual([0, 0, 255, 255]);
  await preview.getByRole('slider', { name: 'Zoom' }).press('End');
  await position.press('Home');
  // The small preview by the sliders follows the banner. The profile card keeps its blue avatar.
  await expect.poll(() => centre(thumbnail)).toEqual([255, 0, 0, 255]);
  await expect.poll(centre).toEqual([0, 0, 255, 255]);
  await size.selectOption({ label: 'Square · 800 × 800' });
  await expect(preview.getByRole('slider', { name: 'Zoom' })).toHaveValue('100');
  await expect(position).toHaveValue('100');
  await expect.poll(() => centre(thumbnail)).toEqual([0, 0, 255, 255]);
  await expect.poll(centre).toEqual([0, 0, 255, 255]);
  await network.selectOption('linkedin');
  await preview.getByRole('link', { name: 'Back to editing' }).click();
  await editor.getByRole('textbox', { name: 'LinkedIn · Headline' }).fill('Rowan walk organizer');
  await expect(preview).toContainText('Rowan walk organizer');
  await network.selectOption('bluesky');
  await expect(preview).toContainText('Meet at Rowan Pier.');
  await expect.poll(centre).toEqual([0, 0, 255, 255]);

  const saved = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save kit' }).click();
  const path = await (await saved).path();
  expect(await readFile(path, 'utf8')).not.toMatch(/rowan-avatar|data:image|iVBORw0KGgo/);
  await bio.fill('Unsaved edit');
  await editor.locator('input[type=file]').setInputFiles(path);
  await expect(editor.getByRole('group', { name: 'Confirm replacement' })).toContainText('removes your picture');
  await expect(avatar).toBeVisible();
  await expect(preview).toContainText('Unsaved edit');
  await editor.getByRole('button', { name: 'Replace' }).click();
  await expect(preview).toContainText('Meet at Rowan Pier.');
  await expect(avatar).toHaveCount(0);
  await addPicture();
  await expect(avatar).toBeVisible();
  await editor.getByRole('button', { name: 'Start over' }).click();
  await editor.getByRole('button', { name: 'Clear kit and picture' }).click();
  await expect(avatar).toHaveCount(0);
  await expect(preview).not.toContainText('Rowan');
  for (const request of traffic.sent) {
    if (!/^https?:/.test(request.url)) continue;
    expect(request.url + request.body).not.toMatch(/rowan|iVBORw0KGgo|PNG\r\n\x1a\n/i);
    expect(request.headers['content-type'] ?? '').not.toMatch(/^image\//i);
  }
  expect(errors).toEqual([]);
});

for (const width of [375, 1280]) {
  test(`profile text follows its language direction at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 740 : 800 });
    await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);

    const editor = page.getByRole('region', { name: 'Write bios' });
    const preview = page.getByRole('region', { name: 'Profile preview' });
    const description = editor.getByRole('textbox', { name: 'Your description' });
    const version = editor.locator('#version');
    const versions = editor.getByRole('group', { name: 'Choose a version to edit' });
    const arabic = 'مرحبا بالعالم — إطلاق جديد مع تفاصيل واضحة وخطوات تالية غدا.';

    await description.fill(arabic);
    await expect(description).toHaveCSS('direction', 'rtl');
    await expect(version).toHaveCSS('direction', 'rtl');
    const suggested = await version.inputValue();
    await expect(preview.getByText(suggested, { exact: true })).toHaveCSS('direction', 'rtl');

    const customArabic = 'جولة تصوير مجانية يوم الأحد — أحضر هاتفك وسجل الآن.';
    await version.fill(customArabic);
    await versions.getByRole('button', { name: 'LinkedIn' }).click();
    for (const leftToRight of [
      'Passeios fotográficos comunitários gratuitos todos os domingos, com instruções claras para participantes iniciantes.',
      'नए सदस्यों के लिए स्पष्ट निर्देशों के साथ रविवार को निःशुल्क सामुदायिक फोटो वॉक।',
      '初心者向けのわかりやすい案内付きで、毎週日曜日に無料の地域写真ウォークを開催します。',
    ]) {
      await description.fill(leftToRight);
      await expect(description).toHaveCSS('direction', 'ltr');
      await expect(version).toHaveCSS('direction', 'ltr');
    }

    await versions.getByRole('button', { name: 'Bluesky' }).click();
    await expect(version).toHaveValue(customArabic);
    await expect(version).toHaveCSS('direction', 'rtl');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
