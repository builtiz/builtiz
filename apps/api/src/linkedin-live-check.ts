import { connectors, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The LinkedIn live check: runs the LinkedIn connector against a real profile, the way the worker uses it, and
 * says what real LinkedIn answers. LinkedIn signs people in only on its own page, so the check uses a LinkedIn
 * account already connected in Builtiz (Social accounts, Connect LinkedIn) and its stored sign-in. It posts ONE
 * short post that only the person's connections can see, then deletes it. It never sends a post twice: if the
 * answer is unclear it stops and says so. The sign-in is never printed.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… pnpm --filter @builtiz/api run linkedin-live-check -- --post
 *
 * Without --post it only says which account it would use and posts nothing. --keep-seconds 60 waits a minute
 * before deleting, so the post can be seen. SOCIAL_ACCOUNT_ID picks the account when more than one LinkedIn
 * account is connected. With LINKEDIN_DEV_URL set it runs against the stand-in LinkedIn instead.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const keepAt = args.indexOf('--keep-seconds');
const keepSeconds = keepAt >= 0 ? Math.min(Math.max(Number(args[keepAt + 1]) || 0, 0), 600) : 0;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, LINKEDIN_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
// A stand-in address only on this machine, and never where real sign-ins are kept: a real token goes only to LinkedIn.
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('LINKEDIN_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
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
const all = connectors(devUrl ? { linkedin: { authUrl: devUrl, apiUrl: devUrl } } : {});
const networks: Networks = { keys, offered: ['linkedin'], connectors: all, base };
const connector = all.linkedin;

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'linkedin'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected LinkedIn account was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} LinkedIn accounts are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (${r.name})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: ${row.name} (${row.id}), signed in until ${row.signInEndsAt?.toISOString() ?? 'unknown'}.`);
  if (!posting) {
    console.log('Add --post to post one short post that only your connections see, and delete it at once. Nothing was posted.');
    process.exit(0);
  }
  const secrets = await freshSecrets(db, networks, row);
  const expectedId = row.networkAccountId;
  const authorMatches = /^[A-Za-z0-9_-]{1,100}$/.test(expectedId) && secrets?.author === `urn:li:person:${expectedId}`;
  step('read the stored sign-in for the selected author', Boolean(secrets?.accessToken?.trim() && authorMatches));
  if (!secrets?.accessToken?.trim() || !authorMatches) throw new Error('the stored sign-in does not match the selected LinkedIn account: reconnect in Builtiz');

  // Who the sign-in belongs to, as LinkedIn says it.
  const who = await base.http.request({ method: 'GET', url: `${devUrl ?? 'https://api.linkedin.com'}/v2/userinfo`, headers: { authorization: `Bearer ${secrets.accessToken}` }, timeoutMs: 10_000, maxBytes: 100_000 });
  const person = who.status === 200 ? JSON.parse(who.body.toString('utf8')) as { sub?: unknown } | null : null;
  const samePerson = person?.sub === expectedId && !Object.hasOwn(person, 'error');
  step('LinkedIn accepts the sign-in, for the same person', samePerson, `answered ${who.status}`);
  if (!samePerson) throw new Error('the sign-in did not confirm the selected LinkedIn account: reconnect in Builtiz');

  const ctx = { ...base, account: asNetworkAccount(row), secrets };
  const text = `Builtiz live check ${new Date().toISOString()}. This post is deleted right away. #test (seen by connections only)`;
  const prepared = await connector.prepare(ctx, { text });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  // Only the person's connections see it, never the public.
  (prepared.prepared.post as Record<string, unknown>).visibility = 'CONNECTIONS';
  step('prepare the post (escaping, hashtag)', true);

  // Stopped while the post is on its way: it may or may not be on LinkedIn, and it is never sent again.
  const whileSending = () => {
    console.log('\nStopped while posting. Look at your LinkedIn activity and delete the post starting "Builtiz live check" if it is there.');
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const outcome = await connector.publish(ctx, prepared.prepared, connector.newPostKey());
  process.off('SIGINT', whileSending);
  step('post once, seen by connections only', outcome.kind === 'posted', said(outcome));
  if (outcome.kind !== 'posted') {
    console.log(
      outcome.kind === 'unknown'
        ? '\nLinkedIn gave no clear answer. The post is not sent again. Look at your LinkedIn activity and delete the post starting "Builtiz live check" if it is there.'
        : '\nNothing was posted.',
    );
  } else {
    let deleted = false;
    const remove = async () => {
      if (deleted) return;
      deleted = true;
      try {
        await connector.deletePost!(ctx, outcome.externalId);
        step('delete the test post', true);
      } catch (error) {
        step('delete the test post', false, `${error instanceof Error ? error.message : 'unknown'}. Delete it by hand on LinkedIn: ${outcome.url}`);
      }
    };
    process.once('SIGINT', () => {
      console.log('\nStopped. Deleting the test post…');
      void remove().finally(() => process.exit(130));
    });
    if (keepSeconds > 0) {
      console.log(`The post stays ${keepSeconds} seconds before it is deleted: ${outcome.url}`);
      await sleep(keepSeconds * 1000);
    }
    await remove();
  }
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
