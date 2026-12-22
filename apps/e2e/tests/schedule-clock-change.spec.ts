import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

function sql(statement: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('Clock change fixtures require the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function upcomingOverlap(now: number) {
  const thisYear = new Date(now).getUTCFullYear();
  for (const year of [thisYear, thisYear + 1]) {
    const november = Date.UTC(year, 10, 1);
    const firstSunday = 1 + ((7 - new Date(november).getUTCDay()) % 7);
    const octoberEnd = Date.UTC(year, 9, 31);
    const lastSunday = 31 - new Date(octoberEnd).getUTCDay();
    // California and the UK change on different dates. One is within the scheduling window
    // even when the same zone's annual fall transitions are 53 weeks apart.
    for (const candidate of [
      { zone: 'America/Los_Angeles', first: Date.UTC(year, 10, firstSunday, 8, 30) },
      { zone: 'Europe/London', first: Date.UTC(year, 9, lastSunday, 0, 30) },
    ]) {
      if (candidate.first > now + HOUR && candidate.first + HOUR < now + 366 * DAY) {
        return { ...candidate, second: candidate.first + HOUR };
      }
    }
  }
  throw new Error('No upcoming clock change within the scheduling window.');
}

test('a saved repeated time stays put until the person chooses the other occurrence', async ({ page }) => {
  const account = sql('select id from accounts order by created_at limit 1');
  const previousZone = sql(`select coalesce(time_zone, '') from accounts where id = '${account}'`);
  if (previousZone && !/^[A-Za-z0-9_+/-]+$/.test(previousZone)) throw new Error('Unexpected fixture time zone.');
  const place = randomUUID(), draft = randomUUID(), post = randomUUID();
  const { zone, first, second } = upcomingOverlap(Date.now());
  const original = new Date(second).toISOString();
  const title = 'A post during the clock change';
  sql(`begin;
    update accounts set time_zone = '${zone}' where id = '${account}';
    insert into social_accounts (id, account_id, network, network_account_id, handle, name)
      values ('${place}', '${account}', 'bluesky', 'did:plc:${place.replace(/-/g, '')}', 'clock-change.test', 'Clock change');
    insert into drafts (id, account_id, title) values ('${draft}', '${account}', '${title}');
    insert into draft_texts (draft_id, text) values ('${draft}', 'Words for the later occurrence.');
    insert into draft_social_accounts (draft_id, social_account_id) values ('${draft}', '${place}');
    insert into posts (id, account_id, draft_id, text, network, status, publish_at, social_account_id)
      values ('${post}', '${account}', '${draft}', 'Words for the later occurrence.', 'bluesky', 'scheduled', '${original}', '${place}');
    commit;`);
  try {
    await page.goto(`/drafts/${draft}`);
    const more = page.getByRole('button', { name: `More for ${title}` });
    if (!(await more.isVisible())) {
      await page.getByRole('region', { name: 'Open draft' }).getByRole('button', { name: /^(Scheduled|Drafts|Posted)/ }).first().click();
    }
    const sheet = page.getByRole('dialog', { name: 'Change time' });
    async function openSheet() {
      await more.click();
      await page.getByRole('menuitem', { name: 'Change time' }).click();
    }
    const atFromDatabase = () => Number(sql(`select extract(epoch from publish_at) * 1000 from posts where id = '${post}'`));
    const isMove = (request: { method(): string; url(): string }) =>
      request.method() === 'PATCH' && request.url().endsWith(`/api/posts/${post}/move-reviewed`);
    let moves = 0;
    page.on('request', (request) => { if (isMove(request)) moves += 1; });

    await openSheet();
    const occurrence = sheet.getByLabel('Which occurrence?');
    await expect(occurrence).toHaveValue(String(second));
    await expect(occurrence.locator('option:checked')).toHaveText(/second/);
    await sheet.getByRole('button', { name: 'Keep this time' }).click();
    await expect(sheet).toBeHidden();
    expect(moves).toBe(0);
    expect(atFromDatabase()).toBe(second);

    await openSheet();
    await occurrence.selectOption(String(first));
    await expect(occurrence.locator('option:checked')).toHaveText(/first/);
    const moved = page.waitForResponse((response) => isMove(response.request()));
    await sheet.getByRole('button', { name: /^Change to .+GMT/ }).click();
    const result = await moved;
    expect(result.status()).toBe(200);
    const request = result.request().postDataJSON();
    expect(Date.parse(request.publishAt)).toBe(first);
    expect(Date.parse(request.ifPublishAt)).toBe(second);
    expect(request.ifSocialAccountId).toBe(place);
    await expect(sheet).toBeHidden();
    expect(moves).toBe(1);
    expect(atFromDatabase()).toBe(first);
  } finally {
    sql(`begin;
      delete from pgboss.job where name = 'publish-post' and data->>'postId' = '${post}';
      delete from posts where id = '${post}';
      delete from drafts where id = '${draft}';
      delete from social_accounts where id = '${place}';
      update accounts set time_zone = ${previousZone ? `'${previousZone}'` : 'null'} where id = '${account}';
      commit;`);
  }
});
