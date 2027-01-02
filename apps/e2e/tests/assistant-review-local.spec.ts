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

test('Drafts only opens both versions and saved attachments even when a thumbnail is unavailable', async ({ page, traffic }, info) => {
  const [owner, user] = sql(`select memberships.account_id, auth_users.id from memberships
    join auth_users on auth_users.id = memberships.user_id where auth_users.email = '${PERSON.email}'`).split('|');
  expect(owner).toMatch(/^[a-f0-9-]{36}$/);
  expect(user).toMatch(/^[a-f0-9-]{36}$/);
  const [assistant, client, draft, book, map] = Array.from({ length: 5 }, () => randomUUID());
  const description = 'An open book on an orange background';
  const linkedin = 'Our reading room opens at 10 this Sunday. Bring your library card.';
  const bluesky = 'Sunday plans? The reading room opens at 10!';
  const illustration = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="#f76425"/><path d="M14 20 Q36 13 60 24 Q84 13 106 20 V72 Q82 66 60 77 Q38 66 14 72Z" fill="#fff"/><path d="M60 24V77" stroke="#ccbaa0" stroke-width="3"/></svg>';
  try {
    sql(`begin;
      insert into auth_oauth_clients (client_id, redirect_addresses) values ('${client}', array['https://example.test/return']);
      insert into assistants (id, account_id, user_id, client_id, name, client_address, can_post, connected_at)
        values ('${assistant}', '${owner}', '${user}', '${client}', 'Claude', 'example.test', false, now());
      insert into drafts (id, account_id, title, assistant_id) values ('${draft}', '${owner}', 'Sunday hours', '${assistant}');
      insert into draft_texts (draft_id, text) values ('${draft}', 'The reading room opens at 10 this Sunday.');
      insert into draft_versions (draft_id, network, text) values
        ('${draft}', 'linkedin', '${linkedin}'), ('${draft}', 'bluesky', '${bluesky}');
      insert into media (id, account_id, kind, content_type, bytes, width, height, storage_key, etag, received_at, uploaded_at) values
        ('${book}', '${owner}', 'image', 'image/png', 2048, 1200, 900, 'e2e/${book}', 'e2e', now(), now()),
        ('${map}', '${owner}', 'image', 'image/png', 2048, 1200, 900, 'e2e/${map}', 'e2e', now(), now());
      insert into draft_media (draft_id, media_id, position, description) values
        ('${draft}', '${map}', 1, ''), ('${draft}', '${book}', 0, '${description}');
      commit;`);
    await page.route(`**/api/media/${book}/small`, route => route.fulfill({ contentType: 'image/svg+xml', body: illustration }));
    await page.route(`**/api/media/${map}/small`, route => route.fulfill({ status: 404 }));
    const link = '/approvals?draft=' + draft;
    const row = page.locator('#approval-' + draft);
    for (const width of [1366, 820, 375]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto(link);
      await expect(row).toBeFocused();
      await expect(row.getByText(linkedin, { exact: true })).toBeVisible();
      await expect(row.getByText(bluesky, { exact: true })).toBeVisible();
      await row.getByRole('button', { name: 'Show all: Sunday hours' }).press('Enter');
      const files = row.getByRole('list', { name: '2 images' });
      await expect(files.getByText(description, { exact: true })).toBeVisible();
      await expect(files.getByText(description, { exact: true })).not.toHaveClass(/sr-only/);
      await expect(files.getByText('Preview unavailable')).toBeVisible();
      await expect(files.getByText('No image description')).toBeVisible();
      await expect(files.getByRole('link', { name: 'Open image 1', exact: true })).toHaveAttribute('href', `/api/media/${book}/file`);
      await expect(files.getByRole('link', { name: 'Open image 2', exact: true })).toHaveAttribute('href', `/api/media/${map}/file`);
      await expect.poll(() => files.locator('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      await expect(row.getByRole('link', { name: /^Choose account/ })).toHaveAttribute('href', `/drafts/${draft}?from=approvals&step=accounts`);
      await expect(row.getByRole('button', { name: /Approve & schedule/ })).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`review-files-${width}.png`), fullPage: true, animations: 'disabled' });
      await row.getByRole('button', { name: 'Show less: Sunday hours' }).click();
      await expect(files.getByRole('link')).toHaveCount(0);
    }
    expect(traffic.sent.filter(r => r.url.endsWith('/file'))).toHaveLength(0);
    await page.context().route(`**/api/media/${map}/file`, route => route.fulfill({ contentType: 'image/svg+xml', body: illustration }));
    await row.getByRole('button', { name: 'Show all: Sunday hours' }).click();
    const [original] = await Promise.all([
      page.waitForEvent('popup'),
      row.getByRole('link', { name: 'Open image 2', exact: true }).click(),
    ]);
    await expect(original).toHaveURL(E2E.appUrl + `/api/media/${map}/file`);
    await original.close();
    await row.getByRole('link', { name: /^Choose account/ }).click();
    await expect(page).toHaveURL(E2E.appUrl + `/drafts/${draft}?from=approvals&step=accounts`);
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Back to Approvals' }).click();
    await expect(row).toBeFocused();
    await expect(row.getByText(linkedin, { exact: true })).toBeVisible();
    expect(sql(`select count(*) from posts where draft_id = '${draft}'`)).toBe('0');
    expect(sql(`select count(*) from draft_social_accounts where draft_id = '${draft}'`)).toBe('0');
    sql(`update drafts set deleted_at = now() where id = '${draft}'`);
    await page.reload();
    await expect(row).toHaveCount(0);
    await expect(page.getByText('That draft is no longer in this list.', { exact: false })).toBeVisible();
  } finally {
    sql(`delete from drafts where id = '${draft}';
      delete from media where id in ('${map}', '${book}');
      delete from assistants where id = '${assistant}';
      delete from auth_oauth_clients where client_id = '${client}';`);
  }
});
