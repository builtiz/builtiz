import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';

function sql(statement: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Delivery profile fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

const address = 'https://www.threads.com/@paper.walks';
const title = 'A sketch walk by the lake';

test.describe('check a delivery without leaving the draft', () => {
  let id: string, post: string, draft: string;
  let profile: { id: string; network: string; networkAccountId: string; handle: string };
  test.beforeEach(() => {
    const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
    if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
    id = randomUUID();
    post = randomUUID();
    draft = randomUUID();
    profile = { id, network: 'threads', networkAccountId: '34567890123456', handle: 'paper.walks' };
    sql(`begin;
      insert into social_accounts (id, account_id, network, network_account_id, handle, name)
        values ('${id}', '${account}', 'threads', '${profile.networkAccountId}', '${profile.handle}', 'Paper Walks');
      insert into drafts (id, account_id, title) values ('${draft}', '${account}', '${title}');
      insert into draft_texts (draft_id, text) values ('${draft}', 'Join us at the boat house this Saturday. Bring a pencil and a sketchbook.');
      insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${id}');
      insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, social_account_id, post_key)
        values ('${post}', '${account}', '${draft}', 'Join us at the boat house this Saturday. Bring a pencil and a sketchbook.',
          'threads', 'unconfirmed', 'unclear', now() - interval '2 hours', '${id}', gen_random_uuid()::text);
      commit;`);
  });
  test.afterEach(() => {
    sql(`begin;
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id = '${id}';
      commit;`);
  });

  const check = () => `/api/social-accounts/${id}/profile/check`;
  const row = (page: Page) => page.locator(`li[data-post-id="${post}"]`);
  const button = (page: Page) => row(page).getByRole('button', { name: /Open Threads profile/ });
  const read = () => sql(`select row_to_json(p)::text from posts p where id = '${post}'`);
  const setup = async (page: Page, failed = false) => {
    await page.route((url) => url.pathname === '/api/social-accounts', (route) => route.fulfill({ json: {
      accounts: [{ ...profile, name: 'Paper Walks', state: 'connected', problem: null, signInEndsAt: null,
        textMax: null, senderName: null, avatarUrl: null, connectedAt: '2026-12-12T15:00:00Z', onHold: 0 }],
      turnedOn: true, offered: [], onTestNetwork: 0, counted: [],
    } }));
    await page.goto(`/drafts/${draft}`);
    if (!failed) await expect(button(page)).toBeVisible();
  };

  test('only a confirmed account opens in a separate tab without a referrer or an answer', async ({ page, context, traffic }) => {
    const initial = read();
    let checks = 0;
    await context.route(address, route => route.fulfill({ contentType: 'text/plain', body: 'Fictional profile' }));
    await page.route(url => url.pathname === check(), route => {
      checks++;
      return route.fulfill({ json: { profile } });
    });
    await setup(page);
    expect(checks).toBe(0);
    const opened = context.waitForEvent('page');
    await button(page).press('Enter');
    const other = await opened;
    await expect(other).toHaveURL(address);
    expect(await other.evaluate(() => [window.opener === null, document.referrer])).toEqual([true, '']);
    await other.close();
    expect(checks).toBe(1);
    expect(page.url()).toContain('/drafts/' + draft);
    await expect(row(page).getByRole('button', { name: /It's on Threads/ })).toBeVisible();
    expect(read()).toBe(initial);
    expect(traffic.sent.filter(r => r.method === 'POST' && /\/(settle|schedule|retry-reviewed|post-now)$/.test(r.url))).toHaveLength(0);
  });

  test('a reassigned profile closes the waiting tab and leaves both answers available', async ({ page, context, traffic }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(url => url.pathname === check(), route => route.fulfill({ json: { profile: { ...profile, networkAccountId: '1234' } } }));
    const initial = read();
    await setup(page);
    await button(page).click();
    await expect(page.locator('[data-sonner-toast]')).toContainText('Reconnect this account to confirm its profile.');
    await expect.poll(() => context.pages().length).toBe(1);
    expect(traffic.sent.some(r => r.url === address)).toBe(false);
    await expect(row(page).getByRole('button', { name: /It's not there/ })).toBeVisible();
    expect(read()).toBe(initial);
  });

  test('leaving before the profile check finishes discards the pending tab', async ({ page, context, traffic }) => {
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    await page.route(url => url.pathname === check(), async route => {
      await wait;
      await route.fulfill({ json: { profile } });
    });
    await setup(page);
    const requested = page.waitForRequest(req => new URL(req.url()).pathname === check());
    await button(page).click();
    await requested;
    await expect.poll(() => context.pages().length).toBe(2);
    await page.goto('/social-accounts');
    finish();
    await expect.poll(() => context.pages().length).toBe(1);
    expect(traffic.sent.some(r => r.url === address)).toBe(false);
  });

  test('a blocked tab never starts a profile request or leaves the draft', async ({ page, traffic }) => {
    await page.addInitScript(() => { window.open = () => null; });
    await setup(page);
    await button(page).click();
    await expect(page.locator('[data-sonner-toast]')).toContainText('Your browser blocked the new tab.');
    expect(traffic.sent.some(r => new URL(r.url).pathname === check())).toBe(false);
    await expect(button(page)).toBeEnabled();
    expect(page.url()).toContain('/drafts/' + draft);
  });

  test('an inconclusive check allows another explicit check, without using the old handle', async ({ page, context, traffic }) => {
    let checks = 0;
    await page.route(url => url.pathname === check(), route => {
      checks++;
      return route.fulfill({ json: { profile: null } });
    });
    await setup(page);
    await button(page).click();
    await expect(page.locator('[data-sonner-toast]')).toContainText('Builtiz could not confirm this profile.');
    await expect.poll(() => context.pages().length).toBe(1);
    await expect(button(page)).toBeEnabled();
    expect(checks).toBe(1);
    expect(traffic.sent.some(r => r.url === address)).toBe(false);
  });

  test('a timed out check releases the button and never follows a late answer', async ({ page, context, traffic }) => {
    await page.clock.install();
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname === check(), async route => {
      await wait;
      await route.fulfill({ json: { profile } });
    });
    await setup(page);
    const requested = page.waitForRequest(req => new URL(req.url()).pathname === check());
    await button(page).click();
    await requested;
    await page.clock.fastForward(15_100);
    await expect(page.locator('[data-sonner-toast]')).toContainText('The profile check timed out.');
    await expect.poll(() => context.pages().length).toBe(1);
    await expect(button(page)).toBeEnabled();
    release();
    expect(traffic.sent.some(r => r.url === address)).toBe(false);
  });

  test('a reused tab stays on the page chosen by the person', async ({ page, context, traffic }) => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname === check(), async route => {
      await wait;
      await route.fulfill({ json: { profile } });
    });
    await setup(page);
    const opened = context.waitForEvent('page');
    await button(page).click();
    const other = await opened;
    const chosen = 'https://walk.example.test/notes';
    await context.route(chosen, route => route.fulfill({ contentType: 'text/plain', body: 'My notes' }));
    await other.goto(chosen);
    release();
    await expect(button(page)).toBeEnabled();
    await expect(other).toHaveURL(chosen);
    expect(traffic.sent.some(r => r.url === address)).toBe(false);
    await other.close();
  });

  for (const changed of [false, true]) {
    test(`the API checks the reviewed failure before scheduling for later (changed: ${changed})`, async ({ page }) => {
      sql(`update posts set status = 'failed', problem = 'refused' where id = '${post}'`);
      try {
        await setup(page, true);
        await page.getByRole('button', { name: /^Schedule on Threads/ }).click();
        const confirm = page.getByRole('dialog').getByRole('button', { name: /^Schedule on Threads/ });
        await expect(confirm).toBeVisible();
        if (changed) sql(`update posts set problem = 'not_on_network' where id = '${post}'`);
        const response = page.waitForResponse(res => new URL(res.url()).pathname === `/api/drafts/${draft}/schedule-reviewed`);
        await confirm.click();
        expect((await response).status()).toBe(changed ? 409 : 201);
        expect(sql(`select status from posts where id = '${post}'`)).toBe(changed ? 'failed' : 'canceled');
        expect(sql(`select count(*) from posts where draft_id = '${draft}' and status = 'scheduled'`)).toBe(changed ? '0' : '1');
        if (!changed) await expect(page.locator('[data-settled="scheduled"]')).toBeVisible();
      } finally {
        sql(`delete from pgboss.job where name = 'publish-post' and data->>'postId' in (select id::text from posts where draft_id = '${draft}');
             delete from posts where draft_id = '${draft}' and id <> '${post}';`);
      }
    });
  }

  test('Schedule for later sends the failed delivery shown in the check and never falls back on a missing route', async ({ page }) => {
    sql(`update posts set status = 'failed', problem = 'not_on_network' where id = '${post}'`);
    const initial = read();
    const paths: string[] = [];
    await page.route(url => url.pathname.startsWith(`/api/drafts/${draft}/`) &&
      /\/(schedule|schedule-reviewed|retry-reviewed)$/.test(url.pathname), route => {
      paths.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 404, json: { message: 'Check this post again before scheduling.' } });
    });
    await setup(page, true);
    await page.getByRole('button', { name: /^Schedule on Threads/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/An earlier post may still appear/)).toBeVisible();
    const request = page.waitForRequest(req => new URL(req.url()).pathname.endsWith('/schedule-reviewed'));
    await dialog.getByRole('button', { name: /^Schedule on Threads/ }).click();
    expect((await request).postDataJSON()).toMatchObject({
      socialAccountIds: [id], publishAt: expect.any(String),
      failedReviews: [{ postId: post, socialAccountId: id, network: 'threads', state: 'failed',
        problem: 'not_on_network', publishAt: expect.any(String) }],
    });
    await expect(page.getByText('Check this post again before scheduling.', { exact: false }).first()).toBeVisible();
    expect(paths).toEqual([`/api/drafts/${draft}/schedule-reviewed`]);
    expect(read()).toBe(initial);
  });

  test('a missing delivery opens review from the failed menu without recommending a retry', async ({ page }) => {
    sql(`update posts set status = 'failed', problem = 'not_found_after_check' where id = '${post}'`);
    await page.goto('/?view=failed');
    await page.getByRole('button', { name: 'More for ' + title }).click();
    await expect(page.getByRole('menuitem', { name: 'Schedule again' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Check delivery' }).click();
    await expect(row(page)).toContainText('It may still appear.');
    await expect(row(page)).toContainText('Nothing posts until you confirm.');
    const before = read();
    await row(page).getByRole('button', { name: /Review retry on Threads/ }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: /Post now on Threads/ });
    await expect(dialog.getByText(/An earlier post may still appear/)).toBeFocused();
    await expect(confirm).toHaveAccessibleDescription(/Check @paper.walks on Threads before sending again/);
    await page.keyboard.press('Control+Enter');
    await expect(confirm).toBeFocused();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    expect(read()).toBe(before);
  });
});
