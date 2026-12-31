import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [320, 375, 1280]) {
  test(`the full demo keeps versions and time together without sending text at ${width}px`, async ({ page }) => {
    const leak: string[] = [];
    const original = 'Bluebird421 at noon';
    page.on('request', req => {
      if ([req.url(), req.postData() ?? ''].some(value => value.includes('Bluebird421'))) leak.push(req.method());
    });
    await page.setViewportSize({ width, height: 812 });
    await page.goto(E2E.siteUrl + '/tour#demo');
    const demo = page.locator('#demo');
    const click = (name: string) => demo.getByRole('button', { name, exact: true }).click();
    const fits = async () => expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(demo.getByRole('button', { name: 'Instagram' })).toHaveCount(0);
    await click('Write my own');
    await expect(demo.getByRole('button', { name: 'Tailor posts' })).toBeDisabled();
    await demo.getByLabel('Main post').fill(original);
    await click('Discord');
    await fits();
    await click('Tailor posts');
    const text = demo.getByLabel('Bluesky version');
    await text.fill('x'.repeat(301));
    await expect(demo.getByRole('button', { name: 'Preview posts' })).toBeDisabled();
    await text.fill('Bluebird421 at lunch');
    await click('Back');
    await demo.getByLabel('Main post').fill(original + ' on Friday');
    await click('Tailor posts');
    await click('Keep this version');
    await fits();
    await click('Preview posts');
    await expect(demo.getByText('Bluebird421 at lunch', { exact: true })).toBeVisible();
    await expect(demo.getByText(original + ' on Friday', { exact: true })).toHaveCount(2);
    await click('12:30 PM');
    await click('Simulate scheduling');
    await expect(demo.getByText('Scheduled', { exact: true })).toHaveCount(3);
    await click('Change time');
    await click('4:00 PM');
    await click('Simulate scheduling');
    await click('Show sample results');
    await expect(demo.getByText('4:00 PM', { exact: true })).toBeVisible();
    await expect(demo.getByText('Posted', { exact: true })).toHaveCount(2);
    await click('Still unsure');
    await expect(demo.getByRole('link', { name: 'get help' })).toBeVisible();
    await click('I found it');
    await expect(demo.getByText('Found by you')).toBeVisible();
    await fits();
    await click('Copy all versions');
    const manual = demo.getByLabel('Select and copy the full text');
    const done = demo.getByRole('button', { name: 'Copy again' });
    await expect(manual.or(done)).toBeVisible();
    if (await manual.isVisible()) await expect(manual).toHaveValue(/Bluebird421 at lunch/);
    const handoff = demo.getByRole('link', { name: 'Open Builtiz to paste' });
    await expect(handoff).toHaveAttribute('href', E2E.appUrl + '/drafts/new?from=demo');
    await fits();
    await click('Edit this draft');
    await expect(demo.getByLabel('Main post')).toHaveValue(original + ' on Friday');
    await page.reload();
    await expect(demo.getByLabel('Main post')).not.toHaveValue(/Bluebird421/);
    expect(leak).toEqual([]);
  });
}

test('a visitor can continue a homepage draft in the guided demo', async ({ page }) => {
  await page.goto(E2E.siteUrl + '/');
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  await page.locator('#demo-post').fill('Meet me at the fountain.');
  await page.getByRole('link', { name: 'Continue in the full demo' }).click();
  await expect(page.locator('#trial-source')).toHaveValue('Meet me at the fountain.');
});
