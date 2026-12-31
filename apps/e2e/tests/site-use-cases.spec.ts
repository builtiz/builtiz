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

test('example character counts and posting tips lead into each network guide', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/use-cases#newsletter`);
  const article = page.locator('section#newsletter');
  await expect(article.getByText(/X counts every link as 23 characters/)).toBeVisible();
  await expect(article.getByText(/\/ 280/)).toBeVisible();
  await expect(article.getByRole('link', { name: 'LinkedIn posting guide' })).toHaveAttribute('href', '/networks/linkedin#limits');
  await expect(article.getByRole('link', { name: 'X posting guide' })).toHaveAttribute('href', '/networks/x#limits');
});

test.describe('example selection without scripts', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });

  test('shows one example at a time and supports direct links and browser history', async ({ page }) => {
    const scenarioIds = ['launch', 'community', 'event', 'newsletter', 'shop-hours', 'disruption'] as const;
    const activeExample = page.locator(scenarioIds.map(id => `section#${id}:visible`).join(', '));
    await page.goto(`${E2E.siteUrl}/use-cases#community`);
    await expect(activeExample).toHaveCount(1);
    await expect(activeExample).toHaveAttribute('id', 'community');
    await expect(activeExample.getByRole('heading', { name: 'Invite people to a community meetup' })).toBeInViewport();
    await expect(activeExample.getByText('Lantern Repair Club', { exact: true }).first()).toBeVisible();

    await activeExample.getByRole('link', { name: 'All examples' }).click();
    await expect(activeExample).toHaveAttribute('id', 'launch');
    const nav = page.getByRole('navigation', { name: 'Jump to an example' });
    await nav.getByRole('link', { name: /Announce new shop or café hours/ }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/use-cases#shop-hours`);
    await expect(activeExample).toHaveCount(1);
    await expect(activeExample.getByRole('heading', { name: 'Announce new shop or café hours' })).toBeInViewport();
    await expect(activeExample.getByRole('link', { name: /Edit these posts/ })).toHaveAttribute('href', '/tools/social-post-checker#shop-hours');

    await page.goBack();
    await expect(activeExample).toHaveAttribute('id', 'launch');
    await page.goBack();
    await expect(activeExample).toHaveAttribute('id', 'community');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
