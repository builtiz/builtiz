import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [320, 390, 768, 1280]) {
  test(`calendar practice opens a day, changes a sample post's time and undoes the move at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/tour');
    await page.getByRole('tab', { name: 'See the calendar' }).click();
    const practice = page.getByRole('region', { name: 'Try moving a post' });
    const menu = practice.getByRole('button', { name: 'More actions for Ink & Elm workshop' });
    const status = practice.getByRole('status');
    const post = practice.getByRole('article', { name: 'Sample post' });
    const writes: string[] = [];
    page.on('request', req => {
      if (req.url().includes('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method())) writes.push(req.url());
    });
    await expect(post.getByText('9:00 AM', { exact: true })).toBeVisible();
    const overview = practice.getByRole('group', { name: 'Week overview' });
    if (width < 1024) {
      await overview.getByRole('button', { name: /Wed, Jan 13/ }).click();
      await expect(overview.getByRole('button', { name: /Wed, Jan 13/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(practice.getByRole('button', { name: 'Open Wednesday, Jan 13' })).toBeFocused();
      await expect(practice.getByRole('list', { name: 'Week', exact: true })).toBeVisible();
    } else await expect(overview).toBeHidden();
    await practice.getByRole('button', { name: 'Open Tuesday, Jan 12' }).click();
    await expect(practice.getByRole('list', { name: 'Day', exact: true })).toBeVisible();
    await menu.click();
    await page.getByRole('menuitem', { name: 'Change time' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change time' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Date', exact: true }).selectOption('2027-01-13');
    await dialog.getByLabel('Time', { exact: true }).fill('12:30');
    await dialog.getByRole('button', { name: 'Change to Wednesday, Jan 13 at 12:30 PM' }).click();
    await expect(dialog).toBeHidden();
    await expect(post.getByText('12:30 PM', { exact: true })).toBeVisible();
    await expect(status).toContainText('Sample post moved to Wednesday, Jan 13 at 12:30 PM');
    await expect(menu).toBeFocused();
    await practice.getByRole('button', { name: 'Week', exact: true }).click();
    const day = practice.getByRole('list', { name: 'Week', exact: true });
    await expect(day.getByRole('listitem').filter({ has: page.getByRole('article', { name: 'Sample post' }) }).getByRole('button', { name: 'Open Wednesday, Jan 13' })).toBeVisible();
    await practice.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(status).toContainText('Sample post moved back to Tuesday, Jan 12 at 9:00 AM');
    await expect(day.getByRole('listitem').filter({ has: page.getByRole('article', { name: 'Sample post' }) }).getByRole('button', { name: 'Open Tuesday, Jan 12' })).toBeVisible();
    await menu.click();
    await page.getByRole('menuitem', { name: 'Change time' }).click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(post.getByText('9:00 AM', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
