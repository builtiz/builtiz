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
        await page.getByRole('button', { name: /Review before posting/ }).click();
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
