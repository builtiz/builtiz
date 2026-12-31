import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';

function sql(statement: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Manual confirmation fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

test('a lost manual answer stays scoped to the exact account among two on the same network', async ({ page }) => {
  const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
  if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
  const needsAnswer = randomUUID(), sibling = randomUUID(), draft = randomUUID(), uncertainPost = randomUUID(), siblingPost = randomUUID();
  const readPost = (id: string) => sql(`select row_to_json(p)::text from posts p where id = '${id}'`);
  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name)
    values
      ('${needsAnswer}', '${account}', 'mastodon', 'https://unreachable.invalid/@needs-answer', 'needs-answer@unreachable.invalid', ''),
      ('${sibling}', '${account}', 'mastodon', 'https://unreachable.invalid/@sibling', 'sibling@unreachable.invalid', '');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Scoped manual answer fixture');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Scoped manual answer fixture');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${needsAnswer}'), ('${draft}', '${sibling}');
    insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, social_account_id, post_key)
    values
      ('${uncertainPost}', '${account}', '${draft}', 'Scoped manual answer fixture', 'mastodon', 'unconfirmed', 'unclear', now() - interval '2 hours', '${needsAnswer}', gen_random_uuid()::text),
      ('${siblingPost}', '${account}', '${draft}', 'Scoped manual answer fixture', 'mastodon', 'scheduled', null, now() + interval '1 day', '${sibling}', gen_random_uuid()::text);
    commit;`);
  const siblingBefore = readPost(siblingPost);
  let writes = 0, committed = false;
  try {
    await page.route(url => url.pathname === `/api/posts/${uncertainPost}/settle`, async route => {
      writes++;
      const result = await route.fetch();
      expect(result.ok()).toBeTruthy();
      committed = true;
      await route.abort('failed');
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/drafts/${draft}`);
    const outcomes = page.getByRole('list', { name: 'Delivery results' });
    await expect(outcomes.getByText('1 scheduled', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('1 needs attention', { exact: true })).toBeVisible();
    const uncertainRow = page.locator(`[data-post-id="${uncertainPost}"]`);
    const siblingRow = page.locator(`[data-post-id="${siblingPost}"]`);
    await expect(uncertainRow.getByRole('button', { name: /^It's on Mastodon\s*, @needs-answer@unreachable\.invalid$/ })).toBeVisible();
    await expect(uncertainRow.getByRole('button', { name: /^It's not there\s*, @needs-answer@unreachable\.invalid$/ })).toBeVisible();
    await expect(siblingRow.getByText('@sibling@unreachable.invalid', { exact: true })).toBeVisible();

    await uncertainRow.getByRole('button', { name: /^It's not there\s*, @needs-answer@unreachable\.invalid$/ }).click();
    await expect.poll(() => committed).toBe(true);
    await expect.poll(() => sql(`select status from posts where id = '${uncertainPost}'`)).toBe('failed');
    await page.reload();

    await expect(outcomes.getByText('1 scheduled', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('1 needs attention', { exact: true })).toBeVisible();
    const failedRow = page.locator(`[data-post-id="${uncertainPost}"]`);
    const unchangedRow = page.locator(`[data-post-id="${siblingPost}"]`);
    await expect(failedRow.getByRole('button', { name: /^Try again now on Mastodon\s*, @needs-answer@unreachable\.invalid$/ })).toBeVisible();
    await expect(unchangedRow.getByRole('button', { name: /Try again now on Mastodon/ })).toHaveCount(0);
    await expect(unchangedRow.getByText('@sibling@unreachable.invalid', { exact: true })).toBeVisible();
    await expect(unchangedRow.getByText('Scheduled', { exact: true })).toBeVisible();
    expect(writes).toBe(1);
    expect(readPost(siblingPost)).toBe(siblingBefore);
  } finally {
    sql(`begin;
      delete from posts where id in ('${uncertainPost}', '${siblingPost}');
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${needsAnswer}', '${sibling}');
      commit;`);
  }
});

for (const posted of [true, false]) {
  test(`a lost reply after marking ${posted ? 'posted' : 'not there'} reconciles the row without another write`, async ({ page }) => {
    const account = sql(`select m.account_id from memberships m join auth_users u on u.id = m.user_id where u.email = '${PERSON.email}'`);
    if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The signed-in test account was not found.');
    const place = randomUUID(), draft = randomUUID(), post = randomUUID();
    sql(`begin;
      insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      values ('${place}', '${account}', 'mastodon', 'https://unreachable.invalid#1', 'ada@unreachable.invalid', 'Ada');
      insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Manual confirmation fixture');
      insert into draft_texts (draft_id, text) values ('${draft}', 'Manual confirmation fixture');
      insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
      insert into posts (id, account_id, draft_id, text, network, status, problem, publish_at, social_account_id, post_key)
      values ('${post}', '${account}', '${draft}', 'Manual confirmation fixture', 'mastodon', 'unconfirmed', 'unclear', now() - interval '2 hours', '${place}', gen_random_uuid()::text);
      commit;`);
    let writes = 0, committed = false;
    try {
      await page.route(url => url.pathname === `/api/posts/${post}/settle`, async route => {
        writes++;
        const result = await route.fetch();
        expect(result.ok()).toBeTruthy();
        committed = true;
        await route.abort('failed');
      });
      await page.goto(`/drafts/${draft}`);
      await expect(page.getByRole('button', { name: /It's on Mastodon/ })).toBeVisible();
      await page.getByRole('button', { name: posted ? /It's on Mastodon/ : /It's not there/ }).click();
      await expect.poll(() => committed).toBe(true);
      await expect.poll(() => sql(`select status from posts where id = '${post}'`)).toBe(posted ? 'posted' : 'failed');
      await expect(page.getByRole('button', { name: /It's on Mastodon|It's not there/ })).toHaveCount(0);
      await expect(page.getByText("Builtiz couldn't save your answer. Nothing was changed.", { exact: false })).toHaveCount(0);
      if (!posted) {
        await expect(page.getByText('It may still appear. Check Mastodon before trying again.', { exact: false })).toBeVisible();
        await page.getByRole('button', { name: /Try again now on Mastodon/ }).click();
        await expect(page.getByRole('dialog').getByRole('button', { name: /Post now on Mastodon/ })).toBeVisible();
        await page.keyboard.press('Escape');
        expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('1');
      }
      expect(writes).toBe(1);
    } finally {
      sql(`begin;
        delete from posts where id = '${post}';
        delete from drafts where id = '${draft}';
        delete from social_accounts where id = '${place}';
        commit;`);
    }
  });
}
