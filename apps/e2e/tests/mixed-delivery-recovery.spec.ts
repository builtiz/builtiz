import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';

function sql(statement: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Mixed delivery fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

test('a phone shows a completed delivery and safe recovery for a different destination', async ({ page }) => {
  const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
  if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');

  const draft = randomUUID(), linkedIn = randomUUID(), discord = randomUUID();
  const completed = randomUUID(), uncertain = randomUUID();
  const serverId = '1270000000000000011', channelId = '1280000000000000022';
  const channelUrl = `https://discord.com/channels/${serverId}/${channelId}`;
  const postUrl = 'https://www.linkedin.com/feed/update/urn:li:share:1234567890/';
  const records = () => sql(`select row_to_json(p)::text from posts p where draft_id = '${draft}' order by id`);

  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name, discord_guild_id)
    values ('${linkedIn}', '${account}', 'linkedin', '${linkedIn}', '', 'Sam Lee', null),
      ('${discord}', '${account}', 'discord', '${channelId}', '', '#weekend-photo-walk-volunteer-crew', '${serverId}');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Photo walk venue change');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Meet us at the east gate this Saturday.');
    insert into draft_social_accounts (draft_id, social_account_id)
    values ('${draft}', '${linkedIn}'), ('${draft}', '${discord}');
    insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, posted_at, url, social_account_id, post_key)
    values ('${completed}', '${account}', '${draft}', 'Meet us at the east gate this Saturday.', 'linkedin', 'posted', null,
      now() - interval '2 hours', now() - interval '90 minutes', '${postUrl}', '${linkedIn}', gen_random_uuid()::text),
      ('${uncertain}', '${account}', '${draft}', 'Crew, bring the spare badges to the east gate.', 'discord', 'unconfirmed', 'unclear',
      now() - interval '2 hours', null, null, '${discord}', gen_random_uuid()::text);
    commit;`);

  try {
    const original = records();
    const mutations: string[] = [];
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      // The recovery links are inspected as attributes. Abort all non-local requests even if a link is activated.
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return route.abort();
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && /^\/api\/(?:posts|drafts|support)(?:\/|$)/.test(url.pathname)) {
        mutations.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      return route.continue();
    });
    const clipboard: string[] = [];
    await page.exposeFunction('captureDeliveryReference', (value: string) => { clipboard.push(value); });
    await page.addInitScript(() => {
      const writeText = (value: string) => {
        const copy = (window as Window & { captureDeliveryReference?: (value: string) => Promise<void> }).captureDeliveryReference;
        if (!copy) throw new Error('The clipboard fixture is unavailable.');
        return copy(value);
      };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/drafts/${draft}`);
    const posted = page.locator(`[data-post-id="${completed}"]`);
    await expect(posted.getByText('Sam Lee')).toBeVisible();
    await expect(posted.getByText('Posted', { exact: true })).toBeVisible();
    await expect(posted.getByText(/Recorded/)).toBeVisible();
    await expect(posted.getByRole('link', { name: /View on LinkedIn/ })).toHaveAttribute('href', postUrl);
    await expect(posted.getByRole('button')).toHaveCount(0);

    const waiting = page.locator(`[data-post-id="${uncertain}"]`);
    await expect(waiting.getByText('Needs a check')).toBeVisible();
    expect(await waiting.evaluate(row => row.scrollWidth)).toBeLessThanOrEqual(await waiting.evaluate(row => row.clientWidth));
    await expect(waiting.getByText(/Check #weekend-photo-walk-volunteer-crew in Discord before sending again/)).toBeVisible();
    await expect(waiting.getByRole('link', { name: /Open Discord channel/ })).toHaveAttribute('href', channelUrl);
    await expect(waiting.getByRole('button', { name: /Try again|Review before posting|Post now/ })).toHaveCount(0);
    await expect(waiting.getByRole('link', { name: /Contact Builtiz support/ })).toHaveAttribute('href', `/settings/support?topic=publishing&ref=${uncertain}`);
    await waiting.getByRole('button', { name: /Copy reference/ }).click();
    await expect(waiting.getByRole('status')).toHaveText('Reference copied.');
    expect(clipboard).toEqual([uncertain]);
    expect(mutations).toEqual([]);
    expect(records()).toBe(original);
  } finally {
    sql(`begin;
      delete from posts where draft_id = '${draft}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${linkedIn}', '${discord}');
      commit;`);
  }
});
