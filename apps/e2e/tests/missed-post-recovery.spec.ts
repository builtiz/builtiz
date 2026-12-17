import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test, type Traffic } from './traffic.ts';

function sql(text: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Missed-post fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();
}

const recoverPath = (draft: string) => `/api/drafts/${draft}/recover-missed`;
const schedulingRequests = (traffic: Traffic) => traffic.sent
  .filter(({ method }) => method === 'POST')
  .map(({ url }) => new URL(url).pathname)
  .filter((path) => /^\/api\/drafts\/[^/]+\/(recover-missed|schedule)$/.test(path));
const messages = (page: Page) => page.getByRole('region', { name: 'Messages' });
const recover = (page: Page) => page.getByRole('button', { name: 'Give them new times' });

test.describe('giving missed posts new times from Scheduled', () => {
  let place: string;
  let rows: { draft: string; held: string }[];

  test.beforeEach(() => {
    place = randomUUID();
    rows = Array.from({ length: 3 }, () => ({ draft: randomUUID(), held: randomUUID() }));
    const account = sql('select id from accounts order by created_at limit 1');
    const inserts = rows.map(({ draft, held }, index) => `
      insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Missed recovery fixture ${index + 1}');
      insert into draft_texts (draft_id, text) values ('${draft}', 'A missed post from the recovery fixture.');
      insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
      insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, social_account_id)
      values ('${held}', '${account}', '${draft}', 'A missed post from the recovery fixture.', 'bluesky', 'on_hold',
        'needs_reconnecting', now() - interval '${3 - index} hours', '${place}');`).join('\n');
    // No stored sign-in, and no job for an original hold. The stand-in data cannot post.
    sql(`begin;
      insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      values ('${place}', '${account}', 'bluesky', 'did:plc:${place.replace(/-/g, '')}', 'recovery.test', 'Recovery fixture');
      ${inserts}
      commit;`);
  });

  test.afterEach(() => {
    const drafts = rows.map(({ draft }) => `'${draft}'`).join(', ');
    sql(`begin;
      delete from pgboss.job where name = 'publish-post' and data->>'postId' in
        (select id::text from posts where social_account_id = '${place}');
      delete from posts where social_account_id = '${place}';
      delete from drafts where id in (${drafts});
      delete from social_accounts where id = '${place}';
      commit;`);
  });

  async function open(page: Page) {
    await page.goto('/?view=scheduled');
    await expect(page.getByText('3 posts missed their times. Nothing was posted.')).toBeVisible();
  }

  function scheduledCount() {
    return sql(`select count(*) from posts where social_account_id = '${place}'
      and status = 'scheduled' and publish_at > now()`);
  }

  test('schedules each original hold once at its own future time', async ({ page, traffic }) => {
    await open(page);
    await recover(page).press('Enter');
    await expect(messages(page).getByText(/^3 posts are scheduled again\./)).toBeVisible();
    expect(schedulingRequests(traffic)).toEqual(rows.map(({ draft }) => recoverPath(draft)));
    expect(scheduledCount()).toBe('3');
    expect(sql(`select count(distinct publish_at) from posts where social_account_id = '${place}' and status = 'scheduled'`)).toBe('3');
    expect(sql(`select count(*) from posts where social_account_id = '${place}' and status = 'canceled'`)).toBe('3');
  });

  test('keeps a confirmed replacement and stops when a later hold changes', async ({ page, traffic }) => {
    const first = rows[0]!;
    const stale = rows[1]!;
    const untouched = rows[2]!;
    await open(page);
    await page.route((url) => url.pathname === recoverPath(stale.draft), async (route) => {
      // Another tab changed the selected hold after the user saw it. The real API must reject this stale replacement.
      sql(`update posts set publish_at = publish_at - interval '1 minute' where id = '${stale.held}'`);
      await route.continue();
    });
    await recover(page).click();
    await expect(messages(page).getByText('1 of 3 posts is scheduled again. Your Bluesky post changed. Reload Builtiz and review your posts before choosing a new time. We left the rest unchanged.')).toBeVisible();
    expect(schedulingRequests(traffic)).toEqual([recoverPath(first.draft), recoverPath(stale.draft)]);
    expect(scheduledCount()).toBe('1');
    expect(sql(`select count(*) from posts where id in ('${stale.held}', '${untouched.held}') and status = 'on_hold'`)).toBe('2');
  });

  test('asks for a reload when the API lacks recovery and never falls back to Schedule', async ({ page, traffic }) => {
    const first = rows[0]!;
    await open(page);
    await page.route((url) => url.pathname === recoverPath(first.draft), (route) =>
      route.fulfill({ status: 404, json: { message: 'Not Found' } }));
    await recover(page).click();
    await expect(messages(page).getByText('Reload Builtiz and review your posts before choosing a new time. We left the rest unchanged.')).toBeVisible();
    expect(schedulingRequests(traffic)).toEqual([recoverPath(first.draft)]);
    expect(scheduledCount()).toBe('0');
    expect(sql(`select count(*) from posts where social_account_id = '${place}' and status = 'on_hold'`)).toBe('3');
  });
});
