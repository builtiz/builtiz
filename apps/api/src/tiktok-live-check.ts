import { connectors, TIKTOK_DEFAULTS, type CallContext, type CheckAnswer, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The TikTok live check: runs the TikTok connector against a real account, the way the worker uses it, and says what
 * real TikTok answers. TikTok signs people in only on its own page, so the check uses a TikTok account already
 * connected in Builtiz (Social accounts, Connect TikTok, with TIKTOK_OFFERED on where it runs) and its stored sign-in.
 * The sign-in and the app secret are never printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… TIKTOK_CLIENT_KEY=… TIKTOK_CLIENT_SECRET=… pnpm --filter @builtiz/api run tiktok-live-check
 *
 * Without flags it reads only: the account, its permissions, the sign-in's end, and what TikTok lets this account
 * choose (who can see a post, comments, Duet, Stitch, the longest video). --post sends ONE video, visible only to the
 * person (SELF_ONLY), from TIKTOK_VIDEO_URL: an address on a prefix verified in TikTok's developer portal (TikTok fetches
 * it, PULL_FROM_URL), and TIKTOK_VIDEO_SECONDS its length. It then follows the post until TikTok says it is done or
 * failed, and prints what to delete by hand in the TikTok app. It never sends a post twice on its own. --second-init
 * sends the same post again only after a confirmed success. If TikTok creates two posts, delete both.
 * --renew renews the sign-in now and compares its end before and after; TikTok's refresh tokens change on each renewal.
 * A public account before TikTok's approval answers "on hold, the account must be private", and nothing is sent.
 * SOCIAL_ACCOUNT_ID picks the account when more than one is connected. With TIKTOK_DEV_URL it runs against the stand-in.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const secondInit = args.includes('--second-init');
const renewing = args.includes('--renew');
const env = process.env;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, TIKTOK_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen, TIKTOK_CLIENT_KEY: clientKey = '', TIKTOK_CLIENT_SECRET: clientSecret = '' } = env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
// A stand-in address only on this machine, and never where real sign-ins are kept: a real token goes only to TikTok.
if (devUrl && (env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('TIKTOK_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
  process.exit(2);
}
if (posting && !env.TIKTOK_VIDEO_URL) {
  console.log('--post needs TIKTOK_VIDEO_URL: a short MP4 on a prefix verified in TikTok\'s developer portal. Nothing was posted.');
  process.exit(2);
}
const keys = readTokenKeys(tokenKeys);
if (!keys) {
  console.log('TOKEN_KEYS could not be read. Nothing was posted.');
  process.exit(2);
}

let failed = 0;
const step = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const note = (name: string, value: string) => console.log(`INFO  ${name}: ${value}`);
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${'detail' in outcome ? outcome.detail : ''}`);
const answered = (answer: CheckAnswer) => (typeof answer === 'string' ? answer : 'failed' in answer ? `failed (${answer.failed}): ${answer.detail}` : `posted ${answer.url}`);
const when = (ms: number) => (Number.isFinite(ms) ? `${new Date(ms).toISOString()} (${Math.round((ms - Date.now()) / 86_400_000)} days)` : 'not said');

const apiUrl = devUrl ?? TIKTOK_DEFAULTS.apiUrl;
const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors({ tiktok: { clientKey, clientSecret, audited: env.TIKTOK_AUDITED === 'on', ...(devUrl ? { authUrl: devUrl, apiUrl: devUrl } : {}) } });
const networks: Networks = { keys, offered: ['tiktok'], connectors: all, base };
const connector = all.tiktok;

/** Follows a post TikTok took until it is done or failed, at most 5 minutes. */
async function follow(ctx: CallContext, postKey: string, name: string): Promise<CheckAnswer> {
  const started = Date.now();
  let last: CheckAnswer = 'pending';
  while (Date.now() - started < 300_000) {
    last = await connector.checkProcessing!(ctx, { postKey, text: '', sentAfter: new Date(started) });
    if (last !== 'pending') break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  note(`${name} after ${Math.round((Date.now() - started) / 1000)} s`, answered(last));
  return last;
}

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'tiktok'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected TikTok account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} TikTok accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: @${row.handle} (${row.id}).`);
  let secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in (renewed first if due)', Boolean(secrets?.accessToken && secrets.openId === row.networkAccountId));
  if (!secrets?.accessToken?.trim() || secrets.openId !== row.networkAccountId) throw new Error('The stored sign-in does not match the selected TikTok account.');
  note('permissions', secrets.scope || 'not said');
  note('the access token ends', when(Number(secrets.expiresAt)));
  note('the sign-in ends', when(Number(secrets.refreshExpiresAt)));

  if (renewing) {
    const before = secrets;
    // Naming the stored sign-in as refused makes Builtiz renew it now, the way the worker does, and save it.
    const renewed = await freshSecrets(db, networks, row, before);
    step('renew the sign-in', Boolean(renewed?.accessToken && renewed.accessToken !== before.accessToken));
    step('TikTok gave a new refresh token', Boolean(renewed?.refreshToken && renewed.refreshToken !== before.refreshToken));
    note('the sign-in ended before', when(Number(before.refreshExpiresAt)));
    note('the sign-in ends now', when(Number(renewed?.refreshExpiresAt)));
    if (!renewed?.accessToken?.trim() || renewed.openId !== row.networkAccountId || failed) throw new Error('TikTok did not renew the selected account.');
    secrets = renewed;
  }

  const creator = await base.http.request({
    method: 'POST',
    url: new URL('/v2/post/publish/creator_info/query/', apiUrl).toString(),
    headers: { authorization: `Bearer ${secrets.accessToken}`, 'content-type': 'application/json; charset=UTF-8' },
    bytes: Buffer.from('{}'),
    timeoutMs: 10_000,
    maxBytes: 100_000,
  });
  const body = JSON.parse(creator.body.toString('utf8') || '{}') as { data?: Record<string, unknown>; error?: { code?: string } };
  step('TikTok answers what this account can choose', creator.status === 200 && body.error?.code === 'ok', `answered ${creator.status} ${body.error?.code ?? ''}`);
  const data = body.data ?? {};
  if (failed || (Object.hasOwn(data, 'open_id') && data.open_id !== row.networkAccountId) ||
    typeof data.creator_username !== 'string' || !/^[\w.]{1,40}$/.test(data.creator_username) || data.creator_username.toLowerCase() !== row.handle.toLowerCase()) {
    throw new Error('TikTok did not confirm the selected account. Reconnect it before running this check.');
  }
  note('nickname', String(data.creator_nickname ?? 'not said'));
  note('who can see a post', Array.isArray(data.privacy_level_options) ? data.privacy_level_options.join(', ') : 'not said');
  note('comments, Duet, Stitch turned off', `${String(data.comment_disabled)}, ${String(data.duet_disabled)}, ${String(data.stitch_disabled)}`);
  note('longest video', `${String(data.max_video_post_duration_sec)} s`);

  if (!posting) {
    console.log('\nAdd --post with TIKTOK_VIDEO_URL to send one video visible only to you, to delete by hand afterwards. Nothing was posted.');
    process.exit(failed === 0 ? 0 : 1);
  }

  const ctx: CallContext = { ...base, account: asNetworkAccount(row), secrets };
  const text = `Builtiz live check ${new Date().toISOString()}. A test post, visible only to you.`;
  const content = {
    text,
    media: [{ id: 'live-check', contentType: 'video/mp4', width: 1080, height: 1920, description: '', url: env.TIKTOK_VIDEO_URL!, durationMs: Number(env.TIKTOK_VIDEO_SECONDS ?? 5) * 1000 }],
    networkDetails: { visibility: 'SELF_ONLY', allow_comments: false, allow_duet: false, allow_stitch: false, disclose_your_brand: false, disclose_branded: false, made_with_ai: false, photo_title: '', nickname_seen: String(data.creator_nickname ?? '') },
  };
  const prepared = await connector.prepare(ctx, content, undefined, connector.newPostKey());
  if ('kind' in prepared) {
    const expected = prepared.kind === 'held' && prepared.problem === 'account_not_private' && env.TIKTOK_AUDITED !== 'on';
    step(expected ? 'a public account is held before the approval, as it should be' : 'prepare the post', expected, said(prepared));
    console.log('      Nothing was posted.');
    process.exit(expected ? 0 : 1);
  }
  step('prepare the post', true);

  const whileSending = () => {
    console.log(`\nStopped while posting. Look at @${row.handle} in the TikTok app (posts visible only to you) and delete the post starting "Builtiz live check" if it is there.`);
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const outcome = await connector.publish(ctx, prepared.prepared, prepared.postKey ?? '');
  step('TikTok took the post and is processing it', outcome.kind === 'processing', said(outcome));
  if (outcome.kind === 'processing') {
    const done = await follow(ctx, outcome.postKey, 'the post');
    step('TikTok says the post is done', typeof done === 'object' && !('failed' in done));
    if (secondInit && !failed) {
      const again = await connector.publish(ctx, prepared.prepared, prepared.postKey ?? '');
      note('the same post sent again', said(again));
      if (again.kind === 'processing') await follow(ctx, again.postKey, 'the second send');
    }
  }
  process.off('SIGINT', whileSending);
  console.log(`\nLook at @${row.handle} in the TikTok app (posts visible only to you) and delete every post starting "Builtiz live check".`);
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'no message');
} finally {
  await pool.end();
}
process.exit(failed === 0 ? 0 : 1);
