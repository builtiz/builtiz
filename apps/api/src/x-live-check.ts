import { connectors, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The X live check: runs the X connector against a real X account, the way the worker uses it, and says what real
 * X answers. X signs people in only on its own page, so the check uses an X account already connected in Builtiz
 * (Social accounts, Connect X) and its stored sign-in, renewed first if due (which proves the renewal too).
 *
 * With --post it posts ONE short post without a link (X bills $0.015), finds it again by its words the way a lost
 * reply is settled (a few paid reads at $0.005), and deletes it ($0.01). X posts are public: the post is up for a
 * few seconds. With --duplicate it then sends the same words once more, to record what X answers to a duplicate
 * (a refusal is not billed; if X posts it, that one is deleted too). It never sends a post twice on an unclear
 * answer: it stops and says so. No sign-in is ever printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… X_POSTING_CLIENT_ID=… X_POSTING_CLIENT_SECRET=… pnpm --filter @builtiz/api run x-live-check -- --post
 *
 * Without --post it only says which account it would use and what X says of it. --keep-seconds 60 waits before
 * deleting. SOCIAL_ACCOUNT_ID picks the account when more than one X account is connected. With X_DEV_URL set it
 * runs against the stand-in X instead.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const duplicate = args.includes('--duplicate');
const keepAt = args.indexOf('--keep-seconds');
const keepSeconds = keepAt >= 0 ? Math.min(Math.max(Number(args[keepAt + 1]) || 0, 0), 600) : 0;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, X_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen, X_POSTING_CLIENT_ID: clientId, X_POSTING_CLIENT_SECRET: clientSecret } = process.env;
if (!databaseUrl || !tokenKeys || !clientId || !clientSecret) {
  console.log('Set DATABASE_URL, TOKEN_KEYS, X_POSTING_CLIENT_ID and X_POSTING_CLIENT_SECRET: the same values as the API. Nothing was posted.');
  process.exit(2);
}
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('X_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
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
const apiUrl = devUrl ?? 'https://api.x.com';

const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors({ x: { clientId, clientSecret, ...(devUrl ? { authUrl: devUrl, apiUrl: devUrl } : {}) } });
const networks: Networks = { keys, offered: ['x'], connectors: all, base };
const connector = all.x;

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'x'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected X account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} X accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (@${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: @${row.handle} (${row.id}).`);
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in, renewed if due', Boolean(secrets?.accessToken?.trim() && secrets.refreshToken?.trim()));
  if (!secrets?.accessToken?.trim() || !secrets.refreshToken?.trim()) throw new Error('no complete sign-in is stored for this account');

  // Who the sign-in belongs to, as X says it, and whether X calls the account Premium (for a longer post later).
  const who = await base.http.request({ method: 'GET', url: `${apiUrl}/2/users/me?user.fields=subscription_type`, headers: { authorization: `Bearer ${secrets.accessToken}` }, timeoutMs: 10_000, maxBytes: 100_000 });
  const envelope = who.status === 200 ? JSON.parse(who.body.toString('utf8')) as { data?: { id?: unknown; subscription_type?: string } } | null : null;
  const me = envelope?.data;
  const sameAccount = /^[0-9]{1,25}$/.test(row.networkAccountId) && me?.id === row.networkAccountId;
  step('X accepts the sign-in, for the same account', sameAccount, `answered ${who.status}, subscription_type ${sameAccount ? me?.subscription_type ?? 'not given' : 'not verified'}`);
  if (!sameAccount) throw new Error('the sign-in did not confirm the selected X account: reconnect in Builtiz');
  if (!posting) {
    console.log('Add --post to post one short public post without a link and delete it at once (X bills about $0.03 in all). Nothing was posted.');
    process.exit(0);
  }

  const ctx = { ...base, account: asNetworkAccount(row), secrets };
  const text = `Builtiz live check ${new Date().toISOString()}. This post is deleted right away.`;
  const prepared = await connector.prepare(ctx, { text });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  const sentAfter = new Date();
  const whileSending = () => {
    console.log('\nStopped while posting. Look at your X profile and delete the post starting "Builtiz live check" if it is there.');
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const outcome = await connector.publish(ctx, prepared.prepared, connector.newPostKey());
  process.off('SIGINT', whileSending);
  step('post once, without a link', outcome.kind === 'posted', said(outcome));
  if (outcome.kind !== 'posted') {
    console.log(outcome.kind === 'unknown' ? '\nX gave no clear answer. The post is not sent again. Look at your X profile and delete the post starting "Builtiz live check" if it is there.' : '\nNothing was posted.');
  } else {
    const toDelete = [outcome.externalId];
    // Stopped while the post is up (a read, the wait): it is deleted before leaving.
    const whileUp = () => {
      console.log('\nStopped: deleting the test post first.');
      void Promise.allSettled(toDelete.map((id) => connector.deletePost!(ctx, id))).then(() => process.exit(130));
    };
    process.once('SIGINT', whileUp);
    // Found again by its words, as a lost reply is settled: X can take a moment to list a new post.
    // Whatever happens from here (a refused read, a limit), the test post is deleted below.
    try {
      let found: Awaited<ReturnType<typeof connector.findPost>> = 'absent';
      for (let tries = 0; tries < 4 && found === 'absent'; tries += 1) {
        if (tries > 0) await sleep(5_000);
        found = await connector.findPost(ctx, { postKey: 'live-check', text, sentAfter });
      }
      step('find it again by its words (the lost-reply check)', typeof found === 'object' && found.externalId === outcome.externalId, typeof found === 'object' ? found.url : String(found));
      if (duplicate && !failed) {
        const again = await connector.publish(ctx, prepared.prepared, connector.newPostKey());
        if (again.kind === 'posted') toDelete.push(again.externalId);
        console.log(`INFO  the same words sent again: ${said(again)}`);
        if (again.kind === 'unknown' && !said(again).includes('duplicate')) console.log('Look at your X profile: if a second post starting "Builtiz live check" is there, delete it by hand.');
      }
      if (keepSeconds > 0) {
        console.log(`The post stays ${keepSeconds} seconds before it is deleted: ${outcome.url}`);
        await sleep(keepSeconds * 1000);
      }
    } catch (error) {
      step('find it again by its words (the lost-reply check)', false, error instanceof Error ? error.message : 'unknown');
    }
    process.off('SIGINT', whileUp);
    for (const id of toDelete) {
      try {
        await connector.deletePost!(ctx, id);
        step('delete the test post', true);
      } catch (error) {
        step('delete the test post', false, `${error instanceof Error ? error.message : 'unknown'}. Delete it by hand on X: https://x.com/i/web/status/${id}`);
      }
    }
  }
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
