import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

function sql(text: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error('Use the disposable E2E database.');
  return execFileSync('psql', ['-X', database, '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();
}

for (const width of [390, 1366]) {
  test(`the first acknowledged schedule offers next actions at ${width}px`, async ({ page }) => {
    const account = sql('select id from accounts order by created_at limit 1');
    const network = randomUUID();
    const drafts: string[] = [];
    const text = `First scheduled post at ${width}px`;
    try {
      sql(`insert into social_accounts (id, account_id, network, network_account_id, handle, name)
        values ('${network}', '${account}', 'bluesky', 'did:plc:first-schedule-${width}', 'first-schedule-${width}.example.test', 'First schedule')`);
      await page.setViewportSize({ width, height: 844 });
      // The API test covers the firstSchedule decision on real account history. Model this one
      // response for the browser because the shared E2E account can already have delivery history.
      await page.route('**/api/drafts/*/schedule', async route => {
        const response = await route.fetch();
        if (response.status() === 201) await route.fulfill({ response, json: { ...await response.json(), firstSchedule: true } });
        else await route.fulfill({ response });
      });
      await page.goto('/drafts/new');
      const editor = page.getByRole('textbox', { name: 'Text', exact: true });
      await editor.fill(text);
      await expect(page).toHaveURL(/\/drafts\/[a-f0-9-]{36}/);
      const draft = /[a-f0-9-]{36}/.exec(new URL(page.url()).pathname)![0];
      drafts.push(draft);
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      const schedule = page.getByRole('button', { name: /^Schedule on Bluesky/ });
      await expect(schedule).toBeEnabled();
      await schedule.click();
      const responsePromise = page.waitForResponse(response => response.url().endsWith(`/api/drafts/${draft}/schedule`));
      await page.getByRole('dialog').getByRole('button', { name: /^Schedule on Bluesky/ }).click();
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      const bar = page.locator('[data-settled="scheduled"]');
      await expect(bar.getByText('Your first post is scheduled.', { exact: true })).toBeVisible();
      await expect(bar.getByText('Unschedule', { exact: true }).filter({ visible: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'View calendar' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Create another' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      if (width === 390) {
        await bar.getByRole('button', { name: 'Create another' }).click();
        await expect(page).toHaveURL(/\/drafts\/new$/);
        await expect(editor).toBeEmpty();
        expect(sql(`select count(*) from posts where draft_id = '${draft}' and status = 'scheduled'`)).toBe('1');
      } else {
        const { posts } = await response.json();
        const zone = sql(`select time_zone from accounts where id = '${account}'`);
        const date = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
          .format(new Date(posts[0].publishAt));
        await bar.getByRole('button', { name: 'View calendar' }).click();
        await expect(page).toHaveURL(url => url.pathname === '/calendar' && url.searchParams.get('view') === 'day' && url.searchParams.get('date') === date);
      }

      await page.goto(`/drafts/${draft}?view=scheduled`);
      await expect(page.locator('[data-settled="scheduled"]')).toBeVisible();
      await expect(page.getByText('Your first post is scheduled.', { exact: true })).toHaveCount(0);
    } finally {
      for (const draft of drafts) {
        sql(`delete from pgboss.job where name = 'publish-post' and data->>'postId' in (select id::text from posts where draft_id = '${draft}');
             delete from posts where draft_id = '${draft}';
             delete from drafts where id = '${draft}';`);
      }
      sql(`delete from social_accounts where id = '${network}';`);
    }
  });
}
