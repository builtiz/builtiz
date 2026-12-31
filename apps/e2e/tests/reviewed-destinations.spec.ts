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

// The whole browser suite shares one account. A multi-tab edit needs several draft loads and
// saves, so let a nearly spent 600-call minute finish before starting. Never replay a write.
test.beforeEach(async ({}, info) => {
  const used = () => Number(sql(`select coalesce(max(calls), 0) from call_limits
    where key = 'account:' || (select id::text from accounts order by created_at limit 1)
    and window_started_at > now() - interval '1 minute'`));
  const calls = used();
  if (calls < 540) return;
  info.setTimeout(info.timeout + 65_000);
  await test.step(`Wait for the shared test account's request window to reset (${calls} calls)`, async () => {
    await expect.poll(used, { timeout: 65_000, intervals: [1000] }).toBeLessThan(540);
  });
});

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
      const response = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}/update-reviewed`) && r.request().method() === 'POST');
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
    await page.route(`**/api/drafts/${draft}/update-reviewed`, async route => {
      moveTo(second);
      await route.continue();
    }, { times: 1 });
    await submit(first, 409);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('Original announcement.');
    await page.reload();
    await expect(update).toBeEnabled();
    await submit(second, 200);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('A new announcement.');

    const edit = page.getByRole('textbox', { name: 'Text', exact: true });
    const reviewProblem = page.getByText(/refresh the page and check which accounts/i).filter({ visible: true }).last();
    let updateRequests = 0;
    page.on('request', (request) => {
      if (request.url().endsWith(`/api/drafts/${draft}/update-reviewed`) && request.method() === 'POST') updateRequests++;
    });
    // A normal autosave can bring in the other account before an update. A second click must also stay
    // blocked when the first click caused the flush that brought in the other account.
    for (const flushOnUpdate of [false, true]) {
      const destination = flushOnUpdate ? second : first;
      let releaseSave: () => void = () => {};
      const holdSave = new Promise<void>((resolve) => { releaseSave = resolve; });
      await page.route(`**/api/drafts/${draft}`, async route => {
        if (route.request().method() === 'PATCH') {
          await holdSave;
          moveTo(destination);
        }
        await route.continue();
      });
      // Wait for the rich editor to replace the temporary text box after reopening the draft.
      await expect(edit).toHaveAttribute('contenteditable', 'true');
      await expect(edit).toHaveText(flushOnUpdate ? 'Words saved automatically.' : 'A new announcement.');
      const replacement = flushOnUpdate ? 'Words saved on update.' : 'Words saved automatically.';
      await edit.click();
      await expect(edit).toBeFocused();
      const saved = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}`) && r.request().method() === 'PATCH');
      await edit.fill(replacement);
      await expect(edit).toHaveText(replacement);
      if (flushOnUpdate) await update.click();
      releaseSave();
      expect((await saved).ok()).toBe(true);
      await expect(reviewProblem).toBeVisible();
      await expect(update).toBeDisabled();
      await update.click({ force: true });
      await page.getByRole('link', { name: 'Calendar', exact: true }).click();
      await expect(page).toHaveURL(/\/calendar/);
      await expect(reviewProblem).toBeVisible();
      await expect(update).toHaveCount(0);
      expect(updateRequests).toBe(0);
      expect(sql(`select text from posts where id = '${post}'`)).toBe('A new announcement.');
      await page.unroute(`**/api/drafts/${draft}`);
      // Opening the post again shows the current account and allows a reviewed update.
      const reopened = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}`) && r.request().method() === 'GET');
      await page.goto(`/drafts/${draft}`);
      expect((await reopened).status()).toBe(200);
      await expect(update).toBeEnabled();
    }
    await submit(second, 200);
    expect(sql(`select text from posts where id = '${post}'`)).toBe('Words saved on update.');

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
    const patch = page.waitForResponse(r => r.url().endsWith(`/api/posts/${post}/move-reviewed`) && r.request().method() === 'PATCH');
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

test('a draft opened before another tab schedules it requires a fresh look at the account', async ({ page, context }) => {
  const account = sql('select id from accounts order by created_at limit 1');
  const place = randomUUID(), draft = randomUUID();
  sql(`begin;
    insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      values ('${place}', '${account}', 'bluesky', 'did:plc:${place.replace(/-/g, '')}', 'another.test', 'Another');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'A draft in two tabs');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Words before scheduling.');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
    commit;`);
  const otherTab = await context.newPage();
  const draftApi = `/api/drafts/${draft}`;
  let releaseSave: () => void = () => {};
  const holdSave = new Promise<void>((resolve) => { releaseSave = resolve; });
  try {
    await page.goto(`/drafts/${draft}`);
    await otherTab.goto(`/drafts/${draft}`);
    const edit = page.getByRole('textbox', { name: 'Text', exact: true });
    const update = page.getByRole('button', { name: 'Update post', exact: true });
    const reviewProblem = page.getByText(/refresh the page and check which accounts/i).filter({ visible: true }).last();
    await expect(edit).toHaveAttribute('contenteditable', 'true');
    await expect(edit).toHaveText('Words before scheduling.');
    await expect(update).toHaveCount(0);
    await expect(otherTab.getByRole('textbox', { name: 'Text', exact: true })).toHaveText('Words before scheduling.');
    // Both tabs share kept text. Hold saves from either tab until the second tab schedules the earlier revision.
    await context.route(`**${draftApi}`, async (route) => {
      if (route.request().method() === 'PATCH') await holdSave;
      await route.continue();
    });
    const saving = page.waitForRequest((request) => request.url().endsWith(draftApi) && request.method() === 'PATCH');
    await edit.fill('The first tab saved different words.');
    await saving;
    const schedule = await otherTab.evaluate(async ({ draft, place, account }) => {
      const response = await fetch(`/api/drafts/${draft}/schedule`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': account },
        body: JSON.stringify({ revision: 1, socialAccountIds: [place], publishAt: new Date(Date.now() + 86400000).toISOString() }),
      });
      return response.status;
    }, { draft, place, account });
    expect(schedule).toBe(201);
    expect(sql(`select revision from drafts where id = '${draft}'`)).toBe('1');
    releaseSave();
    await expect.poll(() => sql(`select text from draft_texts where draft_id = '${draft}'`)).toBe('The first tab saved different words.');

    await expect(reviewProblem).toBeVisible();
    await expect(update).toBeDisabled();
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await expect(page).toHaveURL(/\/calendar/);
    await expect(reviewProblem).toBeVisible();
    await expect(update).toHaveCount(0);
    expect(sql(`select text from posts where draft_id = '${draft}'`)).toBe('Words before scheduling.');

    await page.goto(`/drafts/${draft}`);
    await expect(update).toBeEnabled();
  } finally {
    releaseSave();
    await context.unroute(`**${draftApi}`);
    await otherTab.close();
    sql(`begin;
      delete from posts where draft_id = '${draft}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id = '${place}';
      commit;`);
  }
});

for (const deferred of [false, true]) {
  test(`changing words and time together ${deferred ? 'after leaving' : 'in the editor'} refuses a stale time without changing the words`, async ({ page }) => {
    const account = sql('select id from accounts order by created_at limit 1');
    const place = randomUUID(), draft = randomUUID(), post = randomUUID();
    const original = new Date(Date.now() + 3 * 86400000).toISOString();
    const earlier = new Date(Date.now() + 86400000).toISOString();
    sql(`begin;
      insert into social_accounts (id, account_id, network, network_account_id, handle, name)
        values ('${place}', '${account}', 'bluesky', 'did:plc:${place.replace(/-/g, '')}', 'edit.test', 'Edit');
      insert into drafts (id, account_id, title) values ('${draft}', '${account}', 'Release news');
      insert into draft_texts (draft_id, text) values ('${draft}', 'The new version is out.');
      insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
      insert into posts (id, account_id, draft_id, text, network, status, publish_at, social_account_id)
        values ('${post}', '${account}', '${draft}', 'Coming soon.', 'bluesky', 'scheduled', '${original}', '${place}');
      commit;`);
    try {
      const update = page.getByRole('button', { name: 'Update post', exact: true });
      const prepare = async (leave = deferred) => {
        await page.goto(`/drafts/${draft}`);
        await expect(update).toBeEnabled();
        const time = page.getByLabel('Time', { exact: true });
        await time.fill((await time.inputValue()).startsWith('10:00') ? '11:00' : '10:00');
        if (leave) {
          await page.getByRole('link', { name: 'Calendar', exact: true }).click();
          await expect(page).toHaveURL(/\/calendar/);
          await expect(update).toBeEnabled();
        }
      };
      const submit = async () => {
        const response = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}/update-and-move`) && r.request().method() === 'POST');
        await update.click();
        return response;
      };
      // A draft autosave can itself bring back a different time before Update post is pressed.
      await prepare(false);
      await page.route(`**/api/drafts/${draft}`, async route => {
        if (route.request().method() === 'PATCH') sql(`update posts set publish_at = '${earlier}' where id = '${post}'`);
        await route.continue();
      });
      // Exercise the hydrated editor, as in the destination-change cases above. The temporary text box can
      // otherwise be replaced while Playwright is filling it and make this timing-dependent test ambiguous.
      const edit = page.getByRole('textbox', { name: 'Text', exact: true });
      await expect(edit).toHaveAttribute('contenteditable', 'true');
      await expect(edit).toHaveText('The new version is out.');
      const saved = page.waitForResponse(r => r.url().endsWith(`/api/drafts/${draft}`) && r.request().method() === 'PATCH');
      await edit.fill('An edited release.');
      await expect(edit).toHaveText('An edited release.');
      const answer = await saved;
      expect(answer.status(), `First autosave must succeed (retry-after: ${answer.headers()['retry-after'] ?? 'none'}).`).toBe(200);
      expect(sql(`select text from draft_texts where draft_id = '${draft}'`)).toBe('An edited release.');
      await expect(page.getByText(/check the accounts and their current times/i).last()).toBeVisible();
      await expect(update).toBeDisabled();
      await page.getByRole('link', { name: 'Calendar', exact: true }).click();
      await expect(page).toHaveURL(/\/calendar/);
      await expect(page.getByText(/check the accounts and their current times/i).last()).toBeVisible();
      await expect(update).toHaveCount(0);
      await page.unroute(`**/api/drafts/${draft}`);
      sql(`update posts set publish_at = '${original}' where id = '${post}'`);
      await prepare();
      // A second tab moves the post earlier, leaving the account and draft revision unchanged.
      await page.route(`**/api/drafts/${draft}/update-and-move`, async route => {
        sql(`update posts set publish_at = '${earlier}' where id = '${post}'`);
        await route.continue();
      }, { times: 1 });
      const conflict = await submit();
      expect(sql(`select text from posts where id = '${post}' and publish_at = '${earlier}'`)).toBe('Coming soon.');
      expect(conflict.status()).toBe(409);
      await expect(page.getByText(/check the accounts and times/i).filter({ visible: true }).last()).toBeVisible();
      if (!deferred) {
        // A refresh used to remove the warning and turn the next press into a content-only update.
        const retry = await submit();
        expect(retry.url()).toContain('/update-and-move');
        expect(retry.status()).toBe(409);
        expect(sql(`select text from posts where id = '${post}' and publish_at = '${earlier}'`)).toBe('Coming soon.');
      }
      expect(conflict.request().postDataJSON().reviewed).toEqual([{ postId: post, socialAccountId: place, ifPublishAt: original }]);

      // Reviewing the time again makes it safe to change both fields in one press.
      await prepare();
      const success = await submit();
      expect(success.status()).toBe(200);
      expect(success.url()).toContain('/update-and-move');
      const at = success.request().postDataJSON().publishAt;
      expect(new Date(at).getTime()).not.toBe(Date.parse(earlier));
      expect(sql(`select text from posts where id = '${post}' and publish_at = '${new Date(at).toISOString()}'`)).toBe('An edited release.');
      if (!deferred) {
        const undo = page.waitForResponse(r => r.url().endsWith(`/api/posts/${post}/move-reviewed`) && r.request().method() === 'PATCH');
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        expect((await undo).status()).toBe(200);
        await page.getByRole('link', { name: 'Calendar', exact: true }).click();
        await expect(page).toHaveURL(/\/calendar/);
        await expect(update).toHaveCount(0);
        expect(sql(`select text from posts where id = '${post}' and publish_at = '${earlier}'`)).toBe('An edited release.');
      }
    } finally {
      sql(`begin;
        delete from posts where id = '${post}';
        delete from drafts where id = '${draft}';
        delete from social_accounts where id = '${place}';
        commit;`);
    }
  });
}
