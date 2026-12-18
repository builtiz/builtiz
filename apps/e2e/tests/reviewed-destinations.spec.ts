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

test('scheduled edits and time changes stop when another tab moves the post', async ({ page }) => {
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
    function moveTo(destination: string) {
      sql(`begin;
        update posts set social_account_id = '${destination}' where id = '${post}';
        update draft_social_accounts set social_account_id = '${destination}' where draft_id = '${draft}';
        commit;`);
    }
    // Another tab moves the same post to another account without changing the draft's words.
    await page.route(`**/api/drafts/${draft}/update`, async route => {
      moveTo(second);
      await route.continue();
    }, { times: 1 });
    await submit(first, 409);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('Original announcement.');
    await page.reload();
    await expect(update).toBeEnabled();
    await submit(second, 200);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('A new announcement.');

    // This time the other tab leaves the time alone. Comparing the timestamp alone would miss the move.
    const originalTime = sql(`select publish_at from posts where id = '${post}'`);
    const more = page.getByRole('button', { name: /^More for A scheduled edit/ });
    if (!(await more.isVisible())) await page.getByRole('region', { name: 'Open draft' }).getByRole('button', { name: /^(Scheduled|Drafts|Posted)/ }).first().click();
    await more.click();
    await page.getByRole('menuitem', { name: 'Change time' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change time' });
    await sheet.getByLabel('Date').fill(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
    await sheet.getByLabel('Time').fill('10:00');
    moveTo(first);
    const patch = page.waitForResponse(r => r.url().endsWith(`/api/posts/${post}`) && r.request().method() === 'PATCH');
    await sheet.getByRole('button', { name: /^Change to / }).click();
    const result = await patch;
    expect(result.request().postDataJSON().ifSocialAccountId).toBe(second);
    expect(result.status()).toBe(409);
    expect(sql(`select publish_at from posts where id = '${post}'`)).toBe(originalTime);
  } finally {
    sql(`begin;
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id in ('${first}', '${second}');
      commit;`);
  }
});
