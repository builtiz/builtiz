import { expect, test } from './traffic.ts';
import { waitForRequestWindow } from './shared-request-window.ts';

test.beforeEach(async ({}, info) => waitForRequestWindow(info));

const account = {
  id: '33333333-3333-4333-8333-333333333333',
  network: 'bluesky',
  networkAccountId: 'did:plc:sample',
  handle: 'paper-studio.example.test',
  name: 'Paper Studio',
  state: 'connected',
  problem: null,
  signInEndsAt: null,
  textMax: null,
  senderName: null,
  avatarUrl: null,
  connectedAt: '2026-12-19T15:00:00Z',
  onHold: 0,
};

for (const width of [390, 768, 1280]) {
  test(`the editor shortcuts reach the real controls at ${width}px without publishing`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [account], offered: ['bluesky'], turnedOn: true, onTestNetwork: 0, counted: [],
    } }));
    await page.goto('/drafts/new');
    const navigation = page.getByRole('group', { name: 'Post preparation' });
    const editor = page.getByRole('textbox', { name: 'Text', exact: true });
    await expect(navigation).toBeVisible();
    await navigation.getByRole('button', { name: 'Write post text' }).click();
    await expect(editor).toBeFocused();
    // The account rail may be a sheet or dock depending on the available composer width.
    await navigation.getByRole('button', { name: 'Accounts and versions' }).click();
    const sheet = page.getByRole('dialog', { name: 'Where this post goes' });
    const destinations = page.getByRole('group', { name: 'Post to' });
    await expect(destinations).toBeVisible();
    const chip = destinations.getByRole('button');
    if (await chip.getAttribute('aria-pressed') === 'false') await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    if (await sheet.isVisible()) await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    const review = navigation.getByRole('button', { name: 'Review post preview' });
    await expect(review).toBeEnabled();
    await review.click();
    const previewSheet = page.getByRole('dialog', { name: 'Preview' });
    if (await previewSheet.isVisible()) {
      await expect(previewSheet.getByRole('group', { name: 'Show it as on' })).toBeVisible();
      await previewSheet.getByRole('button', { name: 'Back to the words' }).click();
    } else {
      await expect(page.getByRole('group', { name: 'Show it as on' })).toBeVisible();
    }
    await navigation.getByRole('button', { name: 'Time to post' }).click();
    await expect(page.getByRole('button', { name: /^Date/ })).toBeFocused();
    await expect(editor).toHaveText('');
    expect(traffic.sent.some(request => request.method === 'POST' && /\/api\/posts(?:\/|$)/.test(request.url))).toBe(false);
  });
}

for (const width of [390, 768, 1280]) {
  test(`an unconnected editor previews draft text locally at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [], offered: ['bluesky', 'linkedin'], turnedOn: true, onTestNetwork: 0, counted: [],
    } }));
    await page.goto('/drafts/new');
    const editor = page.getByRole('textbox', { name: 'Text', exact: true });
    const navigation = page.getByRole('group', { name: 'Post preparation' });
    const words = 'A'.repeat(301);
    await editor.fill(words);
    await navigation.getByRole('button', { name: 'Review post preview' }).click();
    const group = page.getByRole('group', { name: 'Example network' });
    await expect(group).toBeVisible();
    await expect(page.getByText('Bluesky 1 over', { exact: true })).toBeVisible();
    await expect(page.getByText('Example only. No account selected.', { exact: true })).toBeVisible();
    await group.getByRole('button', { name: 'LinkedIn' }).click();
    await expect(page.getByRole('article', { name: 'LinkedIn preview' })).toBeVisible();
    await expect(page.getByText('LinkedIn 2,699 left', { exact: true })).toBeVisible();
    const sheet = page.getByRole('dialog', { name: 'Preview' });
    if (await sheet.isVisible()) await sheet.getByRole('button', { name: 'Back to the words' }).click();
    await expect(editor).toHaveText(words);
    expect(traffic.sent.some(request => request.method === 'POST' && /\/api\/posts(?:\/|$)/.test(request.url))).toBe(false);
  });
}
