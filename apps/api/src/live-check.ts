import { connectors, renewalOf, type HttpAnswer, type Outcome, type Prepared } from '@builtiz/connectors';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';

/** A check by the post's key alone: Bluesky reads a post back by its key. */
const byKey = (postKey: string) => ({ postKey, text: '', sentAfter: new Date(0) });

/**
 * The live check: runs the Bluesky connector against a real account, the way the worker uses it, and says
 * what the real network answers. It posts one short post, reads it back, sends the same key a second time,
 * deletes the post and reads again. Nothing is stored, and the app password is never printed.
 *
 *   BLUESKY_HANDLE=name.bsky.social BLUESKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx pnpm --filter @builtiz/api run bluesky-live-check -- --post
 *
 * With BLUESKY_DEV_URL set it runs against the stand-in instead, to try the command itself.
 */
if (!process.argv.slice(2).includes('--post')) {
  console.log('To publish a Bluesky test post, run pnpm --filter @builtiz/api run bluesky-live-check -- --post. Nothing was posted.');
  process.exit(0);
}

const handle = process.env.BLUESKY_HANDLE;
const password = process.env.BLUESKY_APP_PASSWORD;
if (!handle || !password) {
  console.log('Set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD (an app password, never the main password). Nothing was posted.');
  process.exit(2);
}
function loopbackOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
      (value === url.origin || value === `${url.origin}/`)) return url.origin;
  } catch {
    // An invalid URL cannot be a stand-in origin.
  }
  return undefined;
}

const configuredStandIn = process.env.BLUESKY_DEV_URL;
const devUrl = configuredStandIn ? loopbackOrigin(configuredStandIn) : undefined;
if (configuredStandIn !== undefined && (!devUrl || process.env.NODE_ENV === 'production')) {
  console.log('BLUESKY_DEV_URL needs a loopback origin such as http://127.0.0.1:4010 and is for local tests only. Nothing was posted.');
  process.exit(2);
}
const connector = connectors(devUrl ? { bluesky: { handleLookupUrl: devUrl, plcUrl: `${devUrl}/plc` } } : {}).bluesky;
const http = guardedHttp({ allowLocal: Boolean(devUrl) });
const base = {
  http: {
    async request(input: Parameters<typeof http.request>[0]) {
      // The account's DID can point at a different server. Check the actual request, before sending credentials.
      if (devUrl && new URL(input.url).origin !== devUrl) throw new Error('Stand-in request left its loopback origin');
      return http.request(input);
    },
  },
  resolveTxt: devUrl ? async () => [] : resolveTxt,
  now: () => new Date(),
};

let failed = 0;
const step = (name: string, ok: boolean, note = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
};
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : outcome.kind);

let connected;
try {
  connected = await connector.connect!({ handle, password }, base);
} catch {
  step('connect with the handle and the app password', false);
  console.log('\nNothing was posted.');
  process.exit(1);
}
const { account, secrets } = connected;
step('connect with the handle and the app password', true, `@${account.handle}, server ${new URL(account.serverUrl).host}`);
const ctx = { ...base, account, secrets };
const key = connector.newPostKey();
const text = `Builtiz live check ${new Date().toISOString()}. This post is deleted right away. ${devUrl ? `${devUrl}/page` : 'https://builtiz.com'} #test`;
const collection = 'app.bsky.feed.post';
const recordUri = `at://${account.networkAccountId}/${collection}/${key}`;

function responseBody(reply: HttpAnswer | undefined) {
  try {
    return reply ? JSON.parse(reply.body.toString('utf8')) as { uri?: unknown; cid?: unknown; error?: unknown; value?: { text?: unknown } } | null : null;
  } catch {
    return null;
  }
}

async function publish(prepared: Prepared) {
  const createUrl = `${account.serverUrl}/xrpc/com.atproto.repo.createRecord`;
  let reply: HttpAnswer | undefined;
  const outcome = await connector.publish({
    ...ctx,
    http: {
      async request(input) {
        const response = await ctx.http.request(input);
        if (input.method === 'POST' && input.url === createUrl) reply = response;
        return response;
      },
    },
  }, prepared, key);
  return { outcome, reply };
}

async function readExpectedPost(cid: string) {
  const url = new URL(`${account.serverUrl}/xrpc/com.atproto.repo.getRecord`);
  url.searchParams.set('repo', account.networkAccountId);
  url.searchParams.set('collection', collection);
  url.searchParams.set('rkey', key);
  const reply = await ctx.http.request({ method: 'GET', url: url.toString(), timeoutMs: 10_000, maxBytes: 200_000 });
  if (reply.status !== 200) return false;
  const record = responseBody(reply);
  return record?.uri === recordUri && record.cid === cid && record.value?.text === text;
}

const checkManually = 'Check Bluesky for the post starting "Builtiz live check".';
let cleanupCid: string | undefined;
let interrupted = false;
// Finish the step in progress before cleanup. In particular, deleting during the duplicate
// probe could clear the key before the repeat reaches Bluesky.
const stop = () => { interrupted = true; };
process.on('SIGINT', stop);
try {
  const prepared = await connector.prepare(ctx, { text });
  step('prepare (links, hashtags, link preview)', 'prepared' in prepared, 'prepared' in prepared ? `preview: ${'embed' in (prepared.prepared.record as object) ? 'yes' : 'no'}` : prepared.kind);
  if (!('prepared' in prepared) || interrupted) throw new Error('stopped before sending');
  const first = await publish(prepared.prepared);
  step('post once with a key Builtiz chose', first.outcome.kind === 'posted', said(first.outcome));
  if (first.outcome.kind !== 'posted') {
    if (first.outcome.kind === 'unknown') console.log(checkManually);
    throw new Error('send is not confirmed');
  }
  const created = responseBody(first.reply);
  const cid = created?.uri === recordUri && typeof created.cid === 'string' && created.cid.length > 0 ? created.cid : undefined;
  const confirmed = Boolean(cid && await readExpectedPost(cid).catch(() => false));
  step('read the expected words and revision under that key', confirmed);
  if (!confirmed || !cid) {
    console.log(checkManually);
    throw new Error('record is not confirmed');
  }
  cleanupCid = cid;
  if (interrupted) throw new Error('stopped before the duplicate probe');

  // Disable cleanup while the repeat may still be in flight. On real Bluesky, a known
  // used key previously answered 500 InternalServerError. Require that structured HTTP
  // reply and the unchanged record; a dropped connection has no HTTP reply at all.
  cleanupCid = undefined;
  const second = await publish(prepared.prepared);
  const knownReply = second.outcome.kind === 'unknown' && second.reply?.status === 500 &&
    responseBody(second.reply)?.error === 'InternalServerError';
  const unchanged = knownReply && await readExpectedPost(cid).catch(() => false);
  step('the repeat returned the expected error and the record is unchanged', unchanged);
  if (!unchanged) {
    console.log(checkManually);
    throw new Error('duplicate probe is unresolved');
  }
  cleanupCid = cid;
  if (!interrupted) {
    step('a key that was never used reads as absent', (await connector.findPost(ctx, byKey(connector.newPostKey()))) === 'absent');
    const { secrets: renewed } = renewalOf(await connector.refresh(account, secrets, base));
    step('renew the sign-in', Boolean(renewed.accessJwt && renewed.refreshJwt));
    ctx.secrets = renewed;
  }
} catch {
  if (!interrupted) step('the run stopped early', false);
} finally {
  if (cleanupCid) {
    try {
      if (!ctx.secrets.accessJwt || !await readExpectedPost(cleanupCid)) throw new Error('record no longer confirmed');
      const deleted = await ctx.http.request({
        method: 'POST',
        url: `${account.serverUrl}/xrpc/com.atproto.repo.deleteRecord`,
        headers: { authorization: `Bearer ${ctx.secrets.accessJwt}` },
        json: { repo: account.networkAccountId, collection, rkey: key, swapRecord: cleanupCid },
        timeoutMs: 10_000,
        maxBytes: 100_000,
      });
      if (deleted.status !== 200 || (await connector.findPost(ctx, byKey(key))) !== 'absent') throw new Error('removal is not confirmed');
      step('delete the test post', true);
    } catch {
      step('verify removal of the test post', false, checkManually);
    }
  }
  await connector.signOut(account, ctx.secrets, base).catch(() => undefined);
  process.off('SIGINT', stop);
}
if (interrupted) console.log('Stopped.');
else console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = interrupted ? 130 : failed === 0 ? 0 : 1;
