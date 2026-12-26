import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';
import { expect, test } from './traffic.ts';

function sql(statement: string) {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== `/${E2E.database}`) {
    throw new Error('Assistant review fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

for (const edited of [false, true]) test(edited
  ? 'sign-in preserves both reviewed destinations and an old link cannot approve a changed draft'
  : 'an unchanged draft with a saved time can be scheduled on the first confirmation after sign-in',
async ({ page, traffic }) => {
  const [owner, user] = sql(`select memberships.account_id, auth_users.id from memberships
    join auth_users on auth_users.id = memberships.user_id where auth_users.email = '${PERSON.email}'`).split('|');
  expect(owner).toMatch(/^[a-f0-9-]{36}$/);
  expect(user).toMatch(/^[a-f0-9-]{36}$/);
  const [assistant, client, draft, first, second] = Array.from({ length: 5 }, () => randomUUID());
  const publishAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  try {
    // Sample accounts have no provider credentials. The test schedules 48 hours ahead and removes its jobs.
    sql(`begin;
      insert into auth_oauth_clients (client_id, redirect_addresses) values ('${client}', array['https://example.test/return']);
      insert into assistants (id, account_id, user_id, client_id, name, client_address, can_post, connected_at)
        values ('${assistant}', '${owner}', '${user}', '${client}', 'Review test assistant', 'example.test', true, now());
      insert into social_accounts (id, account_id, network, network_account_id, handle, name) values
        ('${first}', '${owner}', 'bluesky', '${first}', 'review-bsky.test', 'Release profile'),
        ('${second}', '${owner}', 'mastodon', '${second}', 'review@mastodon.test', 'Community profile');
      insert into assistant_social_accounts (assistant_id, social_account_id) values ('${assistant}', '${first}'), ('${assistant}', '${second}');
      insert into drafts (id, account_id, title, proposed_publish_at)
        values ('${draft}', '${owner}', 'Assistant review sample', '${publishAt}'::timestamptz);
      insert into draft_texts (draft_id, text) values ('${draft}', 'Shared wording');
      insert into draft_versions (draft_id, network, text) values
        ('${draft}', 'bluesky', 'Short release note'), ('${draft}', 'mastodon', 'A longer note for the community');
      commit;`);
    const initial = await page.request.post('/api/assistants/review', {
      headers: { origin: E2E.appUrl, 'x-builtiz-client': 'web' },
      data: { draftId: draft, assistant, mode: 'schedule', socialAccountIds: [first, second] },
    });
    expect(initial.status()).toBe(200);
    const proposal = await initial.json() as { link: string; ready: boolean };
    expect(proposal.ready).toBe(true);
    const link = new URL(proposal.link);
    expect(link.pathname).toBe(`/drafts/${draft}/review`);
    // Simulate opening the assistant link in a browser without a Builtiz session.
    await page.context().clearCookies();
    await page.goto(link.pathname + link.search);
    await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === link.pathname + link.search);
    await page.getByLabel('Email', { exact: true }).fill(PERSON.email);
    await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // The signed-in review pins the draft's saved time before confirmation.
    // Sign-in itself preserves the original query and both reviewed destinations.
    expect(link.searchParams.has('at')).toBe(false);
    const pinnedLink = new URL(link.href);
    pinnedLink.searchParams.set('at', publishAt);
    await expect(page).toHaveURL(pinnedLink.href);
    await expect(page.getByRole('heading', { name: 'Review post', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assistant review sample', exact: true })).toBeVisible();
    await expect(page.getByText('Short release note', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('A longer note for the community', { exact: true }).first()).toBeVisible();
    expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('0');
    if (edited) {
      // A later edit expires the old link before it can schedule anything.
      sql(`update drafts set title = 'Later title', revision = revision + 1 where id = '${draft}'`);
      const expired = page.waitForResponse(response => new URL(response.url()).pathname === '/api/assistants/confirm-review');
      await page.getByRole('button', { name: 'Confirm schedule', exact: true }).click();
      expect((await expired).status()).toBe(409);
      await expect(page.getByRole('status').filter({ hasText: 'This review expired or changed' })).toBeVisible();
      expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('0');

      await page.getByRole('button', { name: 'Review again' }).click();
      await expect(page.getByRole('heading', { name: 'Later title' })).toBeFocused();
    }
    const confirmed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/assistants/confirm-review');
    await page.getByRole('button', { name: 'Confirm schedule', exact: true }).click();
    expect((await confirmed).status()).toBe(200);
    await expect(page.getByRole('status').filter({ hasText: 'Scheduled for' })).toBeVisible();
    expect(sql(`select network, text, status, publish_at = '${publishAt}'::timestamptz from posts
      where draft_id = '${draft}' order by network`)).toBe(
      'bluesky|Short release note|scheduled|t\nmastodon|A longer note for the community|scheduled|t',
    );

    // The signed snapshot predates the new posts. Reloading expires it first; a
    // read-only refresh then shows both existing-post blockers without confirming again.
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'This review expired or changed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm schedule' })).toHaveCount(0);
    expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('2');
    await page.getByRole('button', { name: 'Review again' }).click();
    await expect(page.getByText('This draft already has a post for this account. Check its status in Builtiz before trying again.')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Confirm schedule' })).toHaveCount(0);
    expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('2');
    expect(traffic.sent.filter(({ url, method }) => method === 'POST' && new URL(url).pathname === '/api/assistants/confirm-review')).toHaveLength(edited ? 2 : 1);
  } finally {
    sql(`begin;
      delete from pgboss.job where name = 'publish-post' and data->>'postId' in (select id::text from posts where draft_id = '${draft}');
      delete from posts where draft_id = '${draft}';
      delete from assistant_actions where assistant_id = '${assistant}';
      delete from drafts where id = '${draft}';
      delete from assistants where id = '${assistant}';
      delete from auth_oauth_clients where client_id = '${client}';
      delete from social_accounts where id in ('${first}', '${second}');
      commit;`);
  }
});
