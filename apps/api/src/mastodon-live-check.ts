import { connectors, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { contextFor } from './networks/server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The Mastodon live check: runs the Mastodon connector against a real account, the way the worker uses it, and says
 * what the real server answers. It uses a Mastodon account already connected in Builtiz (Social accounts, Connect
 * Mastodon) and its stored sign-in. It posts ONE short post that only the person can see (a direct post that
 * mentions the person by full address, so a mention's rewrite to `@name` is confirmed too), sends it again with the same key to prove the server gives back the first one, reads it back by
 * its words, then deletes it. It never sends a post twice with a new key: if an answer is unclear it stops and says
 * so. The sign-in is never printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… pnpm --filter @builtiz/api run mastodon-live-check -- --post
 *
 * Without --post it only checks the sign-in and reads the server's limit, and posts nothing. --keep-seconds 60 waits
 * a minute before deleting, so the post can be seen. SOCIAL_ACCOUNT_ID picks the account when more than one
 * Mastodon account is connected. With MASTODON_DEV_URL set it runs against the stand-in Mastodon instead.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const keepAt = args.indexOf('--keep-seconds');
const keepSeconds = keepAt >= 0 ? Math.min(Math.max(Number(args[keepAt + 1]) || 0, 0), 600) : 0;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, MASTODON_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
// A stand-in address only on this machine, and never where real sign-ins are kept: a real token goes only to its server.
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('MASTODON_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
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
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${outcome.detail}`);

const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors(devUrl ? { mastodon: { standInUrl: devUrl } } : {});
const networks: Networks = { keys, offered: ['mastodon'], connectors: all, base, localServers: Boolean(devUrl) };
const connector = all.mastodon;

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'mastodon'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected Mastodon account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} Mastodon accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: @${row.handle} (${row.id}) on ${row.serverUrl}, its own limit ${row.textMax ?? 'the default 500'}.`);
  // A Mastodon ID is local to one server. Derive the expected address before a token is read or used.
  const identity = /^([A-Za-z0-9_-]{1,64})@((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*)$/.exec(row.networkAccountId);
  const handle = /^([A-Za-z0-9_]+(?:[.-]+[A-Za-z0-9_]+)*)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(row.handle);
  if (!identity || !handle || handle[1]!.length > 64) throw new Error('the stored Mastodon account is missing its server identity: reconnect in Builtiz');
  const [, expectedId, host] = identity;
  const [, username, domain] = handle;
  const server = devUrl ? `${devUrl.replace(/\/+$/, '')}/s/${host}` : `https://${host}`;
  // A server can serve a handle on its parent domain. The connected account retains the verified handle.
  if (row.serverUrl !== server || (domain !== host && !host!.endsWith(`.${domain}`))) {
    throw new Error('the stored Mastodon host does not match this account: reconnect in Builtiz');
  }
  const app = await contextFor(db, networks, row);
  const appMatches = app.app?.serverUrl === server;
  step("read Builtiz's app on this server", appMatches);
  if (!appMatches) throw new Error('no matching Mastodon app is stored for this server: reconnect in Builtiz');

  // Verify both the local ID and the username this direct post will mention.
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in', Boolean(secrets?.token?.trim()));
  if (!secrets?.token?.trim()) throw new Error('no sign-in is stored for this account');
  const who = await base.http.request({ method: 'GET', url: `${server}/api/v1/accounts/verify_credentials`, headers: { authorization: `Bearer ${secrets.token}` }, timeoutMs: 10_000, maxBytes: 200_000 });
  const me = who.status === 200 ? JSON.parse(who.body.toString('utf8')) as { id?: unknown; username?: unknown; source?: { privacy?: string } } | null : null;
  const samePerson = me !== null && me.id === expectedId && typeof me.username === 'string' &&
    me.username.toLowerCase() === username!.toLowerCase() && !Object.hasOwn(me, 'error');
  step('the server accepts the sign-in, for the same person', samePerson, `answered ${who.status}; their default visibility is ${samePerson ? me?.source?.privacy ?? 'unknown' : 'not verified'}`);
  if (!samePerson) throw new Error('the sign-in did not confirm the selected Mastodon account: reconnect in Builtiz');
  const instance = await base.http.request({ method: 'GET', url: `${row.serverUrl}/api/v2/instance`, timeoutMs: 10_000, maxBytes: 1_000_000 });
  const values = instance.status === 200 ? (JSON.parse(instance.body.toString('utf8')) as { version?: string; configuration?: { statuses?: { max_characters?: number; characters_reserved_per_url?: number } } }) : {};
  step(
    'read the server\'s limit, and it matches the account\'s',
    instance.status === 200 && (values.configuration?.statuses?.max_characters ?? 500) === (row.textMax ?? 500),
    `version ${values.version ?? '?'}, ${values.configuration?.statuses?.max_characters ?? '?'} characters, a link counts ${values.configuration?.statuses?.characters_reserved_per_url ?? '?'}`,
  );
  if (failed) throw new Error('the selected server did not confirm the expected character limit');
  if (!posting) {
    console.log('Add --post to post one short post that only you see, and delete it at once. Nothing was posted.');
    process.exit(0);
  }

  const ctx = { ...app, account: asNetworkAccount(row), secrets };
  // A line break, an & and a link, so reading it back goes through the server's real HTML; and a mention of the
  // person by their full address, which the server keeps as `@name` in the post's source.
  const text = `Builtiz live check ${new Date().toISOString()}.\nOnly you see this post, @${row.handle}, & it is deleted right away. https://builtiz.com`;
  const prepared = await connector.prepare(ctx, { text });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  // A direct post that mentions only the person: only they see it.
  prepared.prepared.visibility = 'direct';
  const sentAfter = new Date();
  const key = connector.newPostKey();

  // Stopped while the post is on its way: it may or may not be there, and it is never sent again with a new key.
  const whileSending = () => {
    console.log('\nStopped while posting. Look at your Mastodon profile and delete the post starting "Builtiz live check" if it is there.');
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const outcome = await connector.publish(ctx, prepared.prepared, key);
  step('post once, seen by you only', outcome.kind === 'posted', said(outcome));
  // The same key within the hour: the server answers the first post, and makes no second one.
  const again = outcome.kind === 'posted' || outcome.kind === 'unknown' ? await connector.publish(ctx, prepared.prepared, key) : outcome;
  process.off('SIGINT', whileSending);
  const posted = outcome.kind === 'posted' ? outcome : again.kind === 'posted' ? again : undefined;
  if (outcome.kind === 'posted') step('send it again with the same key: the same post, not a second', again.kind === 'posted' && again.externalId === outcome.externalId, said(again));
  if (!posted) {
    console.log(outcome.kind === 'unknown' ? '\nThe server gave no clear answer. Look at your Mastodon profile and delete the post starting "Builtiz live check" if it is there.' : '\nNothing was posted.');
  } else {
    let deleted = false;
    const remove = async () => {
      if (deleted) return;
      deleted = true;
      try {
        await connector.deletePost!(ctx, posted.externalId);
        step('delete the test post', true);
      } catch (error) {
        step('delete the test post', false, `${error instanceof Error ? error.message : 'unknown'}. Delete it by hand: ${posted.url}`);
      }
    };
    process.once('SIGINT', () => {
      console.log('\nStopped. Deleting the test post…');
      void remove().finally(() => process.exit(130));
    });
    const found = await connector.findPost(ctx, { postKey: key, text, sentAfter });
    step('read it back by its words, as a lost reply is settled', typeof found === 'object' && found.externalId === posted.externalId, typeof found === 'object' ? found.url : found);
    if (keepSeconds > 0) {
      console.log(`The post stays ${keepSeconds} seconds before it is deleted: ${posted.url}`);
      await sleep(keepSeconds * 1000);
    }
    await remove();
    const gone = await connector.findPost(ctx, { postKey: key, text, sentAfter });
    step('once deleted, it is not found', gone === 'absent', String(gone));
  }
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
