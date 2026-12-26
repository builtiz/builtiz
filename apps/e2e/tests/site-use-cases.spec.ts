import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const examples = [
  {
    id: 'newsletter',
    title: 'Share an article or newsletter',
    first: 'LinkedIn',
    second: 'X',
    original: 'This week’s newsletter covers three ways',
    adapted: 'A clear project handoff answers all three.',
    privateEdit: 'Read my article tomorrow.',
  },
  {
    id: 'shop-hours',
    title: 'Announce new shop or café hours',
    first: 'Bluesky',
    second: 'Mastodon',
    original: 'Our café is open Saturday and Sunday',
    adapted: 'Weekend hours update for our neighbourhood café.',
    privateEdit: 'We open at nine this weekend.',
  },
  {
    id: 'disruption',
    title: 'Share a service disruption update',
    first: 'Telegram',
    second: 'Discord',
    original: 'Please avoid submitting duplicate bookings.',
    adapted: 'Keep customer details in the tracker.',
    privateEdit: 'The next public update is at four.',
  },
] as const;

for (const example of examples) {
  test(`the ${example.id} example has a phone-friendly path to independent versions`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${E2E.siteUrl}/use-cases`);
    const index = page.getByRole('navigation', { name: 'Jump to an example' });
    await expect(index.getByRole('link')).toHaveCount(6);
    await index.getByRole('link', { name: example.title }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/use-cases#${example.id}`);
    const section = page.locator(`section#${example.id}`);
    await expect(section.getByRole('heading', { name: example.title })).toBeInViewport();
    await expect(section.getByText(example.original, { exact: false })).toBeVisible();
    await expect(section.getByText(example.adapted, { exact: false })).toBeVisible();
    if (example.id === 'newsletter') {
      await expect(section.getByRole('link', { name: 'Check how much space your link uses' })).toHaveAttribute('href', '/tools/social-link-checker');
      await expect(section.getByText(/Posting to X with Builtiz requires a/)).toBeVisible();
    }
    if (example.id === 'shop-hours') {
      await expect(section.getByRole('heading', { name: 'Example image description' })).toBeVisible();
      await expect(section.getByRole('link', { name: 'Check your photo and image description' })).toHaveAttribute('href', '/tools/social-image-checker');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await section.getByRole('link', { name: /Edit these posts/ }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/tools/social-post-checker#${example.id}`);
    const first = page.getByLabel(`${example.first} version`, { exact: true });
    const second = page.getByLabel(`${example.second} version`, { exact: true });
    await expect(first).toHaveValue(new RegExp(example.original));
    await expect(second).toHaveValue(new RegExp(example.adapted));
    const original = await second.inputValue();
    await first.fill(example.privateEdit);
    await expect(second).toHaveValue(original);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}
