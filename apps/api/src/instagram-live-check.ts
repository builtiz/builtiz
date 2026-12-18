import { connectors, INSTAGRAM_DEFAULTS, INSTAGRAM_GRAPH_VERSION, type CallContext, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The Instagram live check: runs the Instagram connector against a real professional account, the way the worker uses
 * it, and says what real Meta answers. Meta signs people in only on its own page, so the check uses an Instagram
 * account already connected in Builtiz (Social accounts, Connect Instagram, with INSTAGRAM_OFFERED letting that account
 * in where it runs) and its stored sign-in. The sign-in and the app secret are never printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… INSTAGRAM_APP_ID=… INSTAGRAM_APP_SECRET=… pnpm --filter @builtiz/api run instagram-live-check
 *
 * Without flags it reads only: the token's kind and permissions, its portfolio, the account, and how many of the
 * day's 50 posts are used. --post sends ONE image post with a caption that says it is a test, from INSTAGRAM_IMAGE_URL
 * (a JPEG on the open internet, which Meta fetches), follows it to its address, and prints what to delete by hand in
 * the Instagram app. It never sends a post twice. --cut-publish (with --post) stops waiting for the publish's answer
 * after CUT_MS (150 unless set), as a lost answer would, and never publishes again: it reads the container every 5
 * seconds (READ_EVERY_MS) for 10 minutes and prints when Meta says it is published, which is how late a publish can
 * land. A run that posts ends with one RESULT line, with no account, id or address in it, to keep in docs/connectors.md. Whether this posts at all answers the open question of whether
 * Standard Access posts before Business Verification. SOCIAL_ACCOUNT_ID picks the account when more than one is
 * connected. With INSTAGRAM_DEV_URL it runs against the stand-in.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const cutPublish = args.includes('--cut-publish');
const env = process.env;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, INSTAGRAM_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen, INSTAGRAM_APP_ID: appId = '', INSTAGRAM_APP_SECRET: appSecret = '', INSTAGRAM_CONFIG_ID: configId = '' } = env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
// A stand-in address only on this machine, and never where real sign-ins are kept: a real token goes only to Meta.
if (devUrl && (env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('INSTAGRAM_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
  process.exit(2);
}
if (posting && !/^https:\/\//.test(env.INSTAGRAM_IMAGE_URL ?? '') && !devUrl) {
  console.log('--post needs INSTAGRAM_IMAGE_URL: a JPEG on the open internet, at an https address Meta can fetch. Nothing was posted.');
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

const apiUrl = devUrl ?? INSTAGRAM_DEFAULTS.apiUrl;
const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors({ instagram: { appId, appSecret, configId, ...(devUrl ? { authUrl: devUrl, apiUrl: devUrl, uploadUrl: devUrl } : {}) } });
const networks: Networks = { keys, offered: ['instagram'], connectors: all, base };
const connector = all.instagram;

/** A GET on Meta's API: its status and its JSON. The token goes in the query, as Meta documents; the address is never printed. */
async function graph(path: string, query: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(`/${INSTAGRAM_GRAPH_VERSION}${path}`, apiUrl);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const answer = await base.http.request({ method: 'GET', url: url.toString(), timeoutMs: 10_000, maxBytes: 200_000 });
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(answer.body.toString('utf8') || '{}') as Record<string, unknown>;
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: answer.status, body };
}
const metaError = (body: Record<string, unknown>) => {
  const error = body.error as { code?: number; error_subcode?: number; type?: string } | undefined;
  return error ? `code ${error.code ?? '?'}${error.error_subcode ? `/${error.error_subcode}` : ''} ${error.type ?? ''}` : '';
};

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'instagram'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected Instagram account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} Instagram accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: @${row.handle} (${row.id}).`);
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in', Boolean(secrets?.accessToken && secrets.userId === row.networkAccountId));
  if (!secrets?.accessToken?.trim() || secrets.userId !== row.networkAccountId) throw new Error('The stored sign-in does not match the selected Instagram account.');
  note('the sign-in ends', secrets.expiresAt ? new Date(Number(secrets.expiresAt)).toISOString() : 'never (a system user token)');

  const debug = await graph('/debug_token', { input_token: secrets.accessToken, access_token: `${appId}|${appSecret}` });
  const data = (debug.body.data ?? {}) as { type?: string; is_valid?: boolean; scopes?: string[]; expires_at?: number };
  step('Meta says the token is good', debug.status === 200 && data.is_valid === true, `answered ${debug.status} ${metaError(debug.body)}`);
  note('token kind', String(data.type ?? 'not said'));
  note('permissions', Array.isArray(data.scopes) ? data.scopes.join(', ') : 'not said');
  step('it may publish (instagram_content_publish)', Array.isArray(data.scopes) && data.scopes.includes('instagram_content_publish'));
  const extra = Array.isArray(data.scopes) ? data.scopes.filter((scope) => scope !== 'instagram_basic' && scope !== 'instagram_content_publish') : [];
  step('it holds no permission Builtiz does not use', extra.length === 0, extra.join(', '));

  const profile = await graph(`/${row.networkAccountId}`, { fields: 'id,username,account_type,media_count', access_token: secrets.accessToken });
  step('Meta answers the account', profile.status === 200 && profile.body.id === row.networkAccountId && !Object.hasOwn(profile.body, 'error'), `answered ${profile.status} ${metaError(profile.body)}`);
  if (failed) throw new Error('Instagram did not confirm the selected account and permissions. Reconnect it before running this check.');
  note('username', String(profile.body.username ?? 'not said'));
  const limit = await graph(`/${row.networkAccountId}/content_publishing_limit`, { fields: 'quota_usage,config', access_token: secrets.accessToken });
  note('posts used in the last 24 hours', limit.status === 200 ? JSON.stringify(limit.body.data ?? limit.body) : `not read (${limit.status} ${metaError(limit.body)})`);

  if (!posting) {
    console.log('\nAdd --post with INSTAGRAM_IMAGE_URL to send one test image post, to delete by hand afterwards. Nothing was posted.');
    process.exit(failed === 0 ? 0 : 1);
  }

  const ctx: CallContext = { ...base, account: asNetworkAccount(row), secrets };
  const text = `Builtiz live check ${new Date().toISOString()}. A test post, deleted right after.`;
  const imageUrl = env.INSTAGRAM_IMAGE_URL ?? '';
  const content = { text, media: [{ id: 'live-check', contentType: 'image/jpeg', width: 1080, height: 1080, description: 'A test image for the Builtiz live check.', url: imageUrl }] };
  const whileSending = () => {
    console.log(`\nStopped while posting. Look at @${row.handle} in the Instagram app and delete the post starting "Builtiz live check" if it is there.`);
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const prepared = await connector.prepare(ctx, content, AbortSignal.timeout(60_000), connector.newPostKey(), AbortSignal.timeout(120_000));
  if ('kind' in prepared) {
    step('make the container', false, said(prepared));
    console.log('      Nothing was posted.');
    process.exit(1);
  }
  step('make the container (Meta fetched the image)', true);
  const waited = await connector.waitUntilReady!(ctx, prepared.prepared, prepared.postKey ?? '', AbortSignal.timeout(120_000));
  step('the container is ready', waited === undefined, waited ? said(waited) : '');
  if (waited) process.exit(1);
  const day = new Date().toISOString().slice(0, 10);
  const cutMs = Number(env.CUT_MS ?? 150);
  const sent = Date.now();
  const outcome = await connector.publish(ctx, prepared.prepared, prepared.postKey ?? '', cutPublish ? AbortSignal.timeout(cutMs) : undefined);
  const answeredAfter = Date.now() - sent;
  note('the publish answered after', `${answeredAfter} ms`);
  let result: string;
  if (cutPublish) {
    step('the publish was left with no answer, or had already answered', outcome.kind === 'unknown' || outcome.kind === 'posted', said(outcome));
    const container = (prepared.postKey ?? '').split(':')[0] ?? '';
    // Anything else is a publish that was not left unanswered (the cut came before it left, or Meta refused it):
    // there is nothing to time, and a line saying Meta never published it would be a false measurement.
    const left = outcome.kind === 'unknown' || outcome.kind === 'posted';
    let publishedAfter: number | undefined;
    let firstRead = '';
    for (let i = 0; left && i < 120 && publishedAfter === undefined; i += 1) {
      const state = await graph(`/${container}`, { fields: 'status_code', access_token: secrets.accessToken });
      const code = state.status === 200 ? String(state.body.status_code ?? 'not said') : `answered ${state.status} ${metaError(state.body)}`;
      if (i === 0) firstRead = code;
      if (i === 0 || code === 'PUBLISHED' || i % 12 === 0) note(`the container ${((Date.now() - sent) / 1000).toFixed(1)} s after the publish left`, code);
      if (code === 'PUBLISHED') publishedAfter = Date.now() - sent;
      else await new Promise((resolve) => setTimeout(resolve, Number(env.READ_EVERY_MS ?? 5_000)));
    }
    if (left) note('Meta published it', publishedAfter === undefined ? 'not within 10 minutes: the publish did not reach Meta, and nothing was posted unless it lands later' : `within ${(publishedAfter / 1000).toFixed(1)} s of the publish leaving`);
    const how = outcome.kind === 'posted' ? `the publish had answered within ${cutMs} ms` : `the publish was left after ${cutMs} ms with no answer`;
    const landed = publishedAfter === undefined ? 'Meta never said PUBLISHED in 10 minutes' : firstRead === 'PUBLISHED' ? `Meta said PUBLISHED at the first read, ${(publishedAfter / 1000).toFixed(1)} s after the publish left` : `Meta said ${firstRead} at the first read and PUBLISHED ${(publishedAfter / 1000).toFixed(1)} s after the publish left`;
    result = left ? `${how}; ${landed}.` : `nothing was measured: the publish was not left unanswered, it ended as ${outcome.kind} (not sent, or refused).`;
  } else {
    step('Instagram published the post (Standard Access posts)', outcome.kind === 'posted', said(outcome));
    result = `the publish answered after ${answeredAfter} ms, ${outcome.kind === 'posted' ? 'with the post' : `with no post (${outcome.kind})`}.`;
  }
  console.log(`RESULT  Instagram, ${day}${devUrl ? ', against the stand-in' : ''}: ${result}`);
  process.off('SIGINT', whileSending);
  console.log(`\nLook at @${row.handle} in the Instagram app and delete the post starting "Builtiz live check".`);
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'no message');
} finally {
  await pool.end();
}
process.exit(failed === 0 ? 0 : 1);
