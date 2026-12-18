import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

function sql(text: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Scheduled edit fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();
}

test('a scheduled edit stays off a moved account until the person sees it again', async ({ page }) => {
  const account = sql('select id from accounts order by created_at limit 1');
  const first = randomUUID(), second = randomUUID(), draft = randomUUID(), post = randomUUID();
  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name) values
      ('${first}', '${account}', 'bluesky', 'did:plc:${first.replace(/-/g, '')}', 'first.test', 'First'),
      ('${second}', '${account}', 'bluesky', 'did:plc:${second.replace(/-/g, '')}', 'second.test', 'Second');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'A scheduled edit');
    insert into draft_texts (draft_id, text) values ('${draft}', 'A new announcement.');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${first}');
    insert into posts (id, account_id, draft_id, text, network, status, publish_at, social_account_id)
      values ('${post}', '${account}', '${draft}', 'Original announcement.', 'bluesky', 'scheduled', now() + interval '1 day', '${first}');
    commit;`);
  try {
    const update = page.getByRole('button', { name: 'Update post', exact: true });
    const submit = async (place: string, status: number) => {
      const response = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}/update`) && r.request().method() === 'POST');
      await update.click();
      const answer = await response;
      expect(answer.request().postDataJSON().reviewed).toEqual([{ postId: post, socialAccountId: place }]);
      expect(answer.status()).toBe(status);
    };
    await page.goto(`/drafts/${draft}`);
    await expect(update).toBeEnabled();
    // Another tab moves the same post to another account without changing the draft's words.
    await page.route(`**/api/drafts/${draft}/update`, async route => {
      sql(`begin;
        update posts set social_account_id = '${second}' where id = '${post}';
        update draft_social_accounts set social_account_id = '${second}' where draft_id = '${draft}';
        commit;`);
      await route.continue();
    }, { times: 1 });
    await submit(first, 409);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('Original announcement.');
    await page.reload();
    await expect(update).toBeEnabled();
    await submit(second, 200);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('A new announcement.');
  } finally {
    sql(`begin;
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${first}', '${second}');
      commit;`);
  }
});
