import { expect, test } from './traffic.ts';

for (const width of [320, 390, 768, 1280]) {
  test(`Week overview preserves day navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2026-12-10T17:30:00Z'));
    await page.route('**/api/me', async route => {
      const response = await route.fetch();
      const me = await response.json();
      await route.fulfill({ response, json: { ...me, timeZone: 'America/Los_Angeles' } });
    });
    const post = {
      id: 'fixture-week-post',
      draftId: 'fixture-week-draft',
      title: 'Studio updates',
      excerpt: 'One sample post',
      state: 'scheduled',
      publishAt: '2026-12-11T17:00:00Z',
      postedAt: null,
      network: 'test',
      socialAccount: null,
      url: null,
      problem: null,
      changed: false,
      scheduledBy: null,
    };
    await page.route('**/api/posts?*', route => {
      const url = new URL(route.request().url());
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      if (!from || !to) return route.fallback();
      const posts = from <= post.publishAt && to > post.publishAt ? [post] : [];
      return route.fulfill({ json: { posts, complete: true } });
    });
    await page.goto('/calendar?view=week&date=2026-12-10');
    const week = page.getByRole('list', { name: 'Week', exact: true });
    const overview = page.getByRole('group', { name: 'Week overview' });
    await expect(week.locator('[data-calendar-day]')).toHaveCount(7);
    await expect(week.locator('[data-calendar-day="2026-12-11"]').getByText('Studio updates')).toBeVisible();
    if (width >= 1024) {
      await expect(overview).toBeHidden();
    } else {
      await expect(overview.getByRole('button')).toHaveCount(7);
      const today = overview.getByRole('button', { name: 'Thu, Dec 10, 0 posts' });
      const friday = overview.getByRole('button', { name: 'Fri, Dec 11, 1 post' });
      await expect(today).toHaveAttribute('aria-current', 'date');
      await expect(today).toHaveAttribute('aria-pressed', 'true');
      await today.focus();
      await page.keyboard.press('ArrowRight');
      await expect(friday).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(friday).toHaveAttribute('aria-pressed', 'true');
      const heading = week.locator('[data-calendar-day="2026-12-11"] [data-week-day-heading]');
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(page).toHaveURL(/view=week/);
      await today.click();
      await expect(today).toHaveAttribute('aria-pressed', 'true');
      await expect(week.locator('[data-calendar-day="2026-12-10"] [data-week-day-heading]')).toBeFocused();
      await friday.click();
      await expect(friday).toHaveAttribute('aria-pressed', 'true');
      // Clicking a day's actual heading still opens the full Day view.
      await heading.click();
      await expect(page).toHaveURL(/view=day.*date=2026-12-11/);
      await expect(page.getByRole('list', { name: 'Day', exact: true })).toBeVisible();
      await page.goBack();
      await expect(week).toBeVisible();
      await expect(overview).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
