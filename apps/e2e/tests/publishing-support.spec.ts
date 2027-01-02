import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';

function sql(statement: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Publishing support fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

for (const manual of [true, false]) {
  test(`support preserves a post ${manual ? 'that needs confirmation' : 'that Builtiz is checking'}`, async ({ page }) => {
    const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
    if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
    const place = randomUUID(), draft = randomUUID(), post = randomUUID();
    const draftPath = `/drafts/${draft}`;
    const supportPath = `/settings/support?topic=publishing&ref=${post}`;
    const readPost = () => sql(`select row_to_json(p)::text from posts p where id = '${post}'`);
    sql(`begin;
      insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      values ('${place}', '${account}', 'mastodon', 'https://unreachable.invalid#1', 'ada@unreachable.invalid', 'Ada');
      insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Publishing support fixture');
      insert into draft_texts (draft_id, text) values ('${draft}', 'Publishing support fixture');
      insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
      insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, requeued_at, social_account_id, post_key)
      values ('${post}', '${account}', '${draft}', 'Publishing support fixture', 'mastodon',
        'unconfirmed', ${manual ? "'unclear'" : 'null'}, now() - interval '2 hours', now() + interval '1 day', '${place}', gen_random_uuid()::text);
      commit;`);
    const original = readPost();
    const mutations: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && /^\/api\/(?:posts|drafts|support)(?:\/|$)/.test(path)) {
        mutations.push(`${request.method()} ${path}`);
      }
    });
    try {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(draftPath);
      const row = page.locator(`[data-post-id="${post}"]`);
      const state = row.getByText(manual ? 'Needs you' : 'Checking', { exact: true });
      const confirmation = row.getByRole('button', { name: /It's on Mastodon/ });
      const support = row.getByRole('link', { name: /Contact Builtiz support/ });
      await expect(state).toBeVisible();
      await expect(confirmation).toHaveCount(manual ? 1 : 0);
      await expect(support).toBeVisible();
      await expect(support).toHaveAttribute('href', supportPath);
      await expect(support).not.toHaveAttribute('target', '_blank');
      const writes = await page.evaluateHandle((denied) => {
        const texts: string[] = [];
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            async writeText(text: string) {
              texts.push(text);
              if (denied) throw new Error('clipboard denied');
            },
          },
        });
        return texts;
      }, !manual);
      await row.getByRole('button', { name: /Copy reference/ }).click();
      await expect(row.getByRole('status')).toHaveText(manual ? 'Reference copied.' : 'The support form has the reference.');
      expect(await writes.jsonValue()).toEqual([post]);
      await writes.dispose();
      await page.keyboard.press('Shift+Tab');
      await expect(support).toBeFocused();
      await Promise.all([page.waitForURL(supportPath), page.keyboard.press('Enter')]);
      await expect(page.getByRole('heading', { name: 'Help and feedback' })).toBeVisible();
      await expect(page.getByLabel('Topic')).toHaveValue('Help');
      await expect(page.getByLabel('Reference or other context (optional)')).toHaveValue(post);
      await page.goBack();
      await expect(page).toHaveURL(draftPath);
      await expect(state).toBeVisible();
      await expect(confirmation).toHaveCount(manual ? 1 : 0);
      await expect(support).toHaveAttribute('href', supportPath);
      expect(mutations).toEqual([]);
      expect(readPost()).toBe(original);
    } finally {
      sql(`begin;
        delete from posts where id = '${post}';
        delete from drafts where id = '${draft}';
        delete from social_accounts where id = '${place}';
        commit;`);
    }
  });
}

test('keeps an uncertain delivery tied to its exact account and non-retryable through refresh', async ({ page }) => {
  const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
  if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
  const checking = randomUUID(), other = randomUUID(), draft = randomUUID(), post = randomUUID();
  const draftPath = `/drafts/${draft}`;
  const readPost = () => sql(`select row_to_json(p)::text from posts p where id = '${post}'`);
  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name)
    values
      ('${checking}', '${account}', 'bluesky', 'did:plc:${checking.replace(/-/g, '')}', 'checking.bsky.social', ''),
      ('${other}', '${account}', 'bluesky', 'did:plc:${other.replace(/-/g, '')}', 'other.bsky.social', '');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Uncertain delivery fixture');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Uncertain delivery fixture');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${checking}'), ('${draft}', '${other}');
    insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, requeued_at, social_account_id, post_key)
    values ('${post}', '${account}', '${draft}', 'Uncertain delivery fixture', 'bluesky',
      'unconfirmed', null, now() - interval '2 hours', now() + interval '1 day', '${checking}', gen_random_uuid()::text);
    commit;`);
  const original = readPost();
  const mutations: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && /^\/api\/(?:posts|drafts)(?:\/|$)/.test(path)) {
      mutations.push(`${request.method()} ${path}`);
    }
  });
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(draftPath);
    for (let visit = 0; visit < 2; visit++) {
      const row = page.locator(`[data-post-id="${post}"]`);
      await expect(row.getByText('@checking.bsky.social', { exact: true })).toBeVisible();
      await expect(row.getByText('@other.bsky.social', { exact: true })).toHaveCount(0);
      await expect(row.getByText('Checking', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: /It's on Bluesky/ })).toHaveCount(0);
      await expect(row.getByRole('button', { name: /^(?:Try again now|Review retry) on Bluesky/ })).toHaveCount(0);
      if (visit === 0) await page.reload();
    }
    expect(mutations).toEqual([]);
    expect(readPost()).toBe(original);
  } finally {
    sql(`begin;
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${checking}', '${other}');
      commit;`);
  }
});

test('names the exact account to repair and opens its reconnect path without changing delivery', async ({ page }) => {
  const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
  if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
  const needsHelp = randomUUID(), other = randomUUID(), draft = randomUUID(), post = randomUUID();
  const draftPath = `/drafts/${draft}`;
  const readPost = () => sql(`select row_to_json(p)::text from posts p where id = '${post}'`);
  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name, status, problem)
    values
      ('${needsHelp}', '${account}', 'bluesky', 'did:plc:${needsHelp.replace(/-/g, '')}', 'needs-help.bsky.social', '', 'needs_reconnecting', 'needs_reconnecting'),
      ('${other}', '${account}', 'bluesky', 'did:plc:${other.replace(/-/g, '')}', 'other.bsky.social', '', 'connected', null);
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Account recovery fixture');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Account recovery fixture');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${needsHelp}'), ('${draft}', '${other}');
    insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, social_account_id, post_key)
    values ('${post}', '${account}', '${draft}', 'Account recovery fixture', 'bluesky',
      'on_hold', 'needs_reconnecting', now() - interval '2 hours', '${needsHelp}', gen_random_uuid()::text);
    commit;`);
  const original = readPost();
  const mutations: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && /^\/api\/(?:posts|drafts|social-accounts)(?:\/|$)/.test(path)) {
      mutations.push(`${request.method()} ${path}`);
    }
  });
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(draftPath);
    const row = page.locator(`[data-post-id="${post}"]`);
    await expect(row.getByText('@needs-help.bsky.social', { exact: true })).toBeVisible();
    await expect(row.getByText('Bluesky needs reconnecting. Nothing was posted.', { exact: true })).toBeVisible();
    await expect(row.getByText('@other.bsky.social', { exact: true })).toHaveCount(0);
    const reconnect = row.getByRole('button', { name: /^Reconnect\s*, @needs-help\.bsky\.social$/ });
    await expect(reconnect).toBeVisible();
    await reconnect.click();
    await expect(page.getByRole('heading', { name: 'Reconnect @needs-help.bsky.social' })).toBeVisible();
    await expect(page.getByLabel('App password')).toBeVisible();
    expect(mutations).toEqual([]);
    expect(readPost()).toBe(original);
  } finally {
    sql(`begin;
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${needsHelp}', '${other}');
      commit;`);
  }
});

test('a legacy support link still prefills the Billing topic and reference', async ({ page }) => {
  const reference = randomUUID();
  await page.goto(`/settings/support?ref=${reference}`);
  await expect(page.getByLabel('Topic')).toHaveValue('Billing');
  await expect(page.getByLabel('Reference or other context (optional)')).toHaveValue(reference);
});
