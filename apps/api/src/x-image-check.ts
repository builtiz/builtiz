import { connectors } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { readTokenKeys } from './networks/secrets.js';
import { freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The X image price check (Register 13 Dec, 13): ONE public post with one image and its alt text from an X account
 * connected in Builtiz, deleted at once, so X's developer console shows what a post with an image is billed
 * ($0.015 as "Post: Create" or $0.200 as "with URL"; alt text is "Media Metadata", $0.005). Not part of the
 * product: it calls X directly and no post row is written.
 *
 * Without --post it is a dry run: it prints the exact words, image and alt text and calls X only to check the
 * sign-in. It posts only with --post, and only after the founder's yes to that exact post.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… X_POSTING_CLIENT_ID=… X_POSTING_CLIENT_SECRET=… \
 *     pnpm --filter @builtiz/api run x-image-check -- --image ./test.png --alt "…" --text "…" [--post]
 *
 * It never sends anything twice: an unclear answer stops the run and says what to look at. Each call to X is made
 * once. No sign-in is ever printed. SOCIAL_ACCOUNT_ID picks the account when several X accounts are connected.
 */
const args = process.argv.slice(2);
const value = (flag: string) => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const posting = args.includes('--post');
const imagePath = value('--image');
const altText = value('--alt') ?? '';
const text = value('--text') ?? '';
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, SOCIAL_ACCOUNT_ID: chosen, X_POSTING_CLIENT_ID: clientId, X_POSTING_CLIENT_SECRET: clientSecret } = process.env;
const stop = (line: string): never => {
  console.log(`${line} Nothing was posted.`);
  process.exit(2);
};
if (!databaseUrl || !tokenKeys || !clientId || !clientSecret) stop('Set DATABASE_URL, TOKEN_KEYS, X_POSTING_CLIENT_ID and X_POSTING_CLIENT_SECRET: the same values as the API.');
if (!imagePath || !altText || !text) stop('Give --image <a PNG or JPG file>, --alt "<alt text>" and --text "<the post\'s words>".');
if (text.length > 280 || altText.length > 1000) stop('The words take at most 280 characters and the alt text 1,000.');
if (/https?:\/\/|\bwww\./i.test(text)) stop('The words must hold no link: the check is about what the image alone costs.');
const keys = readTokenKeys(tokenKeys!);
if (!keys) stop('TOKEN_KEYS could not be read.');

const image = await readFile(imagePath!);
const png = image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const jpeg = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
if (!png && !jpeg) stop('The image must be a PNG or a JPG, by its first bytes.');
if (image.length > 5_000_000) stop('The image is over 5 MB, the most X takes.');

console.log('The exact post:');
console.log(`  Words:    ${text}`);
console.log(`  Image:    ${imagePath} (${png ? 'PNG' : 'JPG'}, ${image.length.toLocaleString('en-US')} bytes)`);
console.log(`  Alt text: ${altText}`);

const api = 'https://api.x.com';
const http = guardedHttp({ allowLocal: false });
const base = { http, resolveTxt, now: () => new Date() };
const all = connectors({ x: { clientId: clientId!, clientSecret: clientSecret! } });
const networks: Networks = { keys: keys!, offered: ['x'], connectors: all, base };
const { db, pool } = createDb(databaseUrl!, 1, 'builtiz-x-image-check');

let failed = 0;
const step = (name: string, ok: boolean, note = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
};
/** X's answer in a few words, never a sign-in: the status and the problem's title or detail. */
const said = (answer: { status: number; body: Buffer }) => {
  try {
    const body = JSON.parse(answer.body.toString('utf8')) as { title?: string; detail?: string; errors?: { message?: string; detail?: string }[] };
    return `${answer.status} ${body.detail ?? body.title ?? body.errors?.[0]?.detail ?? body.errors?.[0]?.message ?? ''}`.trim();
  } catch {
    return String(answer.status);
  }
};

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'x'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected X account was found. Nothing was posted.' : `${rows.length} X accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`  Account:  @${row.handle}`);
  const secrets = await freshSecrets(db, networks, row);
  if (!secrets?.accessToken) throw new Error('no sign-in is stored for this account');
  const headers = { authorization: `Bearer ${secrets.accessToken}` };

  const who = await http.request({ method: 'GET', url: `${api}/2/users/me`, headers, timeoutMs: 10_000, maxBytes: 100_000 });
  const me = who.status === 200 ? ((JSON.parse(who.body.toString('utf8')) as { data?: { id?: string } }).data ?? {}) : {};
  step('X accepts the sign-in, for the same account', who.status === 200 && me.id === row.networkAccountId, `answered ${who.status}`);
  if (who.status !== 200 || me.id !== row.networkAccountId) throw new Error('the sign-in was refused or belongs to another account');

  if (!posting) {
    console.log('\nDry run. With --post this uploads the image, adds the alt text, posts once and deletes the post at once (X bills at most about $0.22). Nothing was posted.');
    process.exit(0);
  }

  // 1. The image. Nothing is public yet: a failure here posts nothing.
  const uploaded = await http.request({ method: 'POST', url: `${api}/2/media/upload`, headers, json: { media: image.toString('base64'), media_category: 'tweet_image' }, timeoutMs: 60_000, maxBytes: 100_000 });
  const mediaId = uploaded.status >= 200 && uploaded.status < 300 ? (JSON.parse(uploaded.body.toString('utf8')) as { data?: { id?: string } }).data?.id : undefined;
  step('upload the image', Boolean(mediaId), said(uploaded));
  if (!mediaId) throw new Error('the upload was refused: nothing was posted');

  // 2. Its alt text ("Media Metadata", $0.005). Still nothing public.
  const described = await http.request({ method: 'POST', url: `${api}/2/media/metadata`, headers, json: { id: mediaId, metadata: { alt_text: { text: altText } } }, timeoutMs: 15_000, maxBytes: 100_000 });
  step('add the alt text', described.status >= 200 && described.status < 300, said(described));
  if (described.status < 200 || described.status >= 300) throw new Error('the alt text was refused: nothing was posted');

  // 3. The post, once. From here a post may be public, so an unclear answer is never followed by a second send.
  let created: Awaited<ReturnType<typeof http.request>> | undefined;
  try {
    created = await http.request({ method: 'POST', url: `${api}/2/tweets`, headers, json: { text, media: { media_ids: [mediaId] } }, timeoutMs: 20_000, maxBytes: 100_000 });
  } catch (error) {
    step('post once, with the image', false, error instanceof Error ? error.message : 'unknown');
    console.log(`\nX gave no clear answer. The post is not sent again. Look at @${row.handle} on X now and delete the post if it is there.`);
    throw new Error('unclear answer to the post');
  }
  const postId = created.status === 201 || created.status === 200 ? (JSON.parse(created.body.toString('utf8')) as { data?: { id?: string } }).data?.id : undefined;
  step('post once, with the image', Boolean(postId), postId ? `https://x.com/i/web/status/${postId}` : said(created));
  if (!postId) {
    if (created.status >= 500 || created.status === 429) console.log(`Look at @${row.handle} on X now and delete the post if it is there.`);
    throw new Error('the post was not created');
  }

  // 4. Delete at once, then read it back: gone means the read answers no post.
  const removed = await http.request({ method: 'DELETE', url: `${api}/2/tweets/${postId}`, headers, timeoutMs: 15_000, maxBytes: 100_000 });
  const deleted = removed.status === 200 && (JSON.parse(removed.body.toString('utf8')) as { data?: { deleted?: boolean } }).data?.deleted === true;
  step('delete the post at once', deleted, said(removed));
  if (!deleted) console.log(`Delete it by hand on X now: https://x.com/i/web/status/${postId}`);
  await sleep(2_000);
  const check = await http.request({ method: 'GET', url: `${api}/2/tweets/${postId}`, headers, timeoutMs: 15_000, maxBytes: 100_000 });
  const still = check.status === 200 && Boolean((JSON.parse(check.body.toString('utf8')) as { data?: { id?: string } }).data?.id);
  step('read it back: the post is gone', check.status === 200 && !still, said(check));
  if (still) console.log(`X still shows it. Delete it by hand on X now: https://x.com/i/web/status/${postId}`);
  console.log('\nNow read the usage in the X developer console: one "Post: Create" at $0.015 or one "Post: Create (with URL)" at $0.200, and whether the upload has a row.');
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
