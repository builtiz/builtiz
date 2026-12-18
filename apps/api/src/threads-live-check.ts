import { connectors, THREADS_DEFAULTS, type CallContext, type Outcome, type Secrets } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The Threads live check: runs the Threads connector against a real profile, the way the worker uses it, and says
 * what real Threads answers. Threads signs people in only on its own page, so the check uses a Threads account
 * already connected in Builtiz (Social accounts, Connect Threads) and its stored sign-in. The sign-in is never printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… THREADS_APP_ID=… THREADS_APP_SECRET=… pnpm --filter @builtiz/api run threads-live-check -- --post
 *
 * It checks the account, the token's permissions and end dates, the profile and the day's posts. Builtiz renews the
 * sign-in when due, as it does for posting. --limits also tries to create two containers that it never publishes,
 * one over 500 characters and one with 6 links. With --post it publishes one short post, which on Threads is public.
 * Builtiz asks for no permission to delete, so the check
 * prints the post's address to delete it by hand. It never sends a post twice on its own: an unclear answer is
 * checked by the container's status. --second-publish then publishes the same container again, to learn what
 * Threads does (Meta does not say): it may make a second post, also to delete by hand.
 * --renew renews the sign-in now (Threads allows it once the token is a day old) and compares the end of the person's
 * permission before and after: a public profile's should move about 90 days on, a private one's should stay. Builtiz's
 * reminder before a private profile's end rests on that, so run it once on each kind of profile before Threads opens.
 * SOCIAL_ACCOUNT_ID picks the account when more than one is connected. With THREADS_DEV_URL it runs against the stand-in.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const checkLimits = args.includes('--limits');
const secondPublish = args.includes('--second-publish');
const renewing = args.includes('--renew');
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, THREADS_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen, THREADS_APP_ID: appId = '', THREADS_APP_SECRET: appSecret = '' } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
// A stand-in address only on this machine, and never where real sign-ins are kept: a real token goes only to Threads.
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('THREADS_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
  process.exit(2);
}
const keys = readTokenKeys(tokenKeys);
if (!keys) {
  console.log('TOKEN_KEYS could not be read. Nothing was posted.');
  process.exit(2);
}

let failed = 0;
const step = (name: string, ok: boolean, note = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
};
const note = (name: string, value: string) => console.log(`INFO  ${name}: ${value}`);
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${outcome.detail}`);

const apiUrl = devUrl ?? THREADS_DEFAULTS.apiUrl;
const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors({ threads: { appId, appSecret, ...(devUrl ? { authUrl: devUrl, apiUrl: devUrl } : {}) } });
const networks: Networks = { keys, offered: ['threads'], connectors: all, base };
const connector = all.threads;
/** One read of the Graph API with the person's token. Answers the status and the body; never prints the address. */
const read = async (path: string, query: Record<string, string>) => {
  const url = new URL(path, apiUrl);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const answer = await base.http.request({ method: 'GET', url: url.toString(), timeoutMs: 10_000, maxBytes: 1_000_000 });
  let body: Record<string, unknown> = {};
  try {
    const value = JSON.parse(answer.body.toString('utf8'));
    if (value && typeof value === 'object') body = value as Record<string, unknown>;
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: answer.status, body };
};
const days = (seconds: unknown) => (typeof seconds === 'number' ? `${new Date(seconds * 1000).toISOString()} (${Math.round((seconds * 1000 - Date.now()) / 86_400_000)} days)` : 'not said');

async function run() {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'threads'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected Threads account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} Threads accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: @${row.handle} (${row.id}).`);
  const userId = row.networkAccountId;
  async function verifiedToken(signIn: Secrets | undefined): Promise<string> {
    if (!signIn?.accessToken?.trim()) throw new Error('no sign-in is stored for this account');
    if (!/^\d{1,30}$/.test(userId) || signIn.userId !== userId) {
      throw new Error('the stored sign-in does not match the selected Threads account. Reconnect it before running this check.');
    }
    const who = await read('/v1.0/me', { fields: 'id', access_token: signIn.accessToken });
    if (who.status !== 200 || who.body.id !== userId || Object.hasOwn(who.body, 'error')) {
      throw new Error(`Threads did not confirm the selected account (HTTP ${who.status}). Reconnect it before running this check.`);
    }
    step('Threads accepts the sign-in, for the same person', true);
    return signIn.accessToken;
  }

  let secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in (renewed first if due)', Boolean(secrets?.accessToken && secrets.userId));
  if (!secrets) throw new Error('no sign-in is stored for this account');
  let token = await verifiedToken(secrets);

  if (renewing) {
    const issued = Number(secrets.issuedAt);
    const wait = issued + 86_400_000 - Date.now();
    if (Number.isFinite(issued) && wait > 0) {
      step('renew the sign-in', false, `the token is under a day old; run --renew again after ${new Date(issued + 86_400_000).toISOString()}`);
    } else {
      const before = Number(secrets.grantEndsAt);
      // Naming the stored sign-in as refused makes Builtiz renew it now, the way the worker does, and save it.
      const renewed = await freshSecrets(db, networks, row, secrets);
      step('renew the sign-in', Boolean(renewed?.accessToken && renewed.accessToken !== secrets.accessToken));
      if (renewed?.accessToken) {
        if (renewed.accessToken !== token || renewed.userId !== userId) token = await verifiedToken(renewed);
        secrets = renewed;
      }
      const after = Number(renewed?.grantEndsAt);
      const [stored] = await db.select({ ends: socialAccounts.signInEndsAt }).from(socialAccounts).where(eq(socialAccounts.id, row.id));
      note("the person's permission ended before", Number.isFinite(before) ? new Date(before).toISOString() : 'not known');
      note("the person's permission ends now", Number.isFinite(after) ? new Date(after).toISOString() : 'not known');
      note('moved by', Number.isFinite(before) && Number.isFinite(after) ? `${Math.round((after - before) / 3_600_000)} hours` : 'not known');
      note('Builtiz now shows the sign-in ending', stored?.ends ? stored.ends.toISOString() : 'never (no end)');
      console.log('      A public profile should move about 90 days on and show no end; a private one should stay and show its end.');
    }
  }

  if (appId && appSecret) {
    const debug = await read('/v1.0/debug_token', { access_token: `TH|${appId}|${appSecret}`, input_token: token });
    const data = (debug.body.data ?? {}) as Record<string, unknown>;
    step('Threads describes the token', debug.status === 200 && data.is_valid === true, `answered ${debug.status}`);
    note('permissions', Array.isArray(data.scopes) ? data.scopes.join(', ') : 'not said');
    note('token ends', days(data.expires_at));
    note("the person's permission ends", days(data.data_access_expires_at));
  } else {
    note('token', 'THREADS_APP_ID and THREADS_APP_SECRET are not set, so the token is not described');
  }

  if (failed) throw new Error('Threads did not confirm the selected sign-in. No containers were created.');
  const quota = await read(`/v1.0/${userId}/threads_publishing_limit`, { fields: 'quota_usage,config', access_token: token });
  note("today's posts through the API", quota.status === 200 ? JSON.stringify(quota.body.data ?? quota.body).slice(0, 200) : `answered ${quota.status}`);

  const ctx: CallContext = { ...base, account: asNetworkAccount(row), secrets };
  if (checkLimits) {
    // Two containers Threads should refuse or never publish: the real answers to a long text and to too many links.
    for (const [name, text] of [
      ['a text over 500 characters (never published)', `${'a'.repeat(497)}😀`],
      ['a text with 6 links (never published)', Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`).join(' ')],
    ] as const) {
      const url = new URL(`/v1.0/${userId}/threads`, apiUrl);
      const answer = await base.http.request({
        method: 'POST',
        url: url.toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        bytes: Buffer.from(new URLSearchParams({ media_type: 'TEXT', text, access_token: token }).toString()),
        timeoutMs: 10_000,
        maxBytes: 100_000,
      });
      // The raw answer, with the token cut out should Meta echo it.
      note(name, `answered ${answer.status} ${answer.body.toString('utf8').split(token).join('[token]').slice(0, 300)}`);
    }
  }

  if (!posting) {
    console.log('\nAdd --post to publish one short post (public on Threads), to delete by hand afterwards. Nothing was posted.');
    return;
  }

  const text = `Builtiz live check ${new Date().toISOString()} 🧵 This test post is deleted soon.`;
  const prepared = await connector.prepare(ctx, { text }, undefined, connector.newPostKey());
  if ('kind' in prepared) throw new Error(`the container was refused: ${prepared.detail}`);
  // The post's key is `<container id>:<mark of the words>`: the raw reads below use the id, the connector the key.
  const postKey = prepared.postKey!;
  const containerId = String(prepared.prepared.containerId);
  step('make the container', /^\d+$/.test(containerId) && postKey.startsWith(`${containerId}:`));
  const started = Date.now();
  const waited = await connector.waitUntilReady!(ctx, prepared.prepared, postKey, AbortSignal.timeout(120_000));
  step('the container is ready', waited === undefined, waited ? said(waited) : `${Date.now() - started} ms`);
  if (waited) throw new Error('the container never became ready');

  const whileSending = () => {
    console.log(`\nStopped while posting. Look at @${row.handle} on Threads and delete the post starting "Builtiz live check" if it is there.`);
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  let outcome = await connector.publish(ctx, prepared.prepared, postKey);
  process.off('SIGINT', whileSending);
  if (outcome.kind === 'unknown') {
    const found = await connector.findPost(ctx, { postKey, text, sentAfter: new Date(started - 5_000) });
    note('the answer was unclear; the container says', typeof found === 'string' ? found : found.url);
    if (typeof found !== 'string') outcome = { kind: 'posted', ...found };
  }
  step('publish once', outcome.kind === 'posted', said(outcome));
  if (outcome.kind === 'posted') {
    note('delete it by hand', outcome.url);
    const status = await read(`/v1.0/${containerId}`, { fields: 'id,status,error_message', access_token: token });
    step("the container's status says PUBLISHED", status.body.status === 'PUBLISHED', JSON.stringify(status.body).slice(0, 200));
    const found = await connector.findPost(ctx, { postKey, text, sentAfter: new Date(started - 5_000) });
    step('the check finds the post by its container', typeof found !== 'string' && found.externalId === outcome.externalId);
    if (secondPublish && !failed) {
      const again = await connector.publish(ctx, prepared.prepared, postKey);
      note('a second publish of the same container', said(again));
      const list = await read(`/v1.0/${userId}/threads`, { fields: 'id,text', since: String(Math.floor(started / 1000) - 60), access_token: token });
      const copies = Array.isArray(list.body.data) ? (list.body.data as Array<{ text?: string }>).filter((post) => post.text === text).length : -1;
      note('posts with these words now', `${copies}${copies > 1 ? ': delete the second one by hand too' : ''}`);
    }
  } else if (outcome.kind === 'unknown') {
    console.log(`\nThreads gave no clear answer. The post is not sent again. Look at @${row.handle} on Threads and delete the post starting "Builtiz live check" if it is there.`);
  } else {
    console.log('\nNothing was posted.');
  }
}

try {
  await run();
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
