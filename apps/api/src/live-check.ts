import { ConnectRefused, connectors, renewalOf, type Outcome } from '@builtiz/connectors';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';

/** A check by the post's key alone: Bluesky reads a post back by its key. */
const byKey = (postKey: string) => ({ postKey, text: '', sentAfter: new Date(0) });

/**
 * The live check: runs the Bluesky connector against a real account, the way the worker uses it, and says
 * what the real network answers. It posts one short post, reads it back, sends the same key a second time,
 * deletes the post and reads again. Nothing is stored, and the app password is never printed.
 *
 *   BLUESKY_HANDLE=name.bsky.social BLUESKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx pnpm --filter @builtiz/api run bluesky-live-check
 *
 * With BLUESKY_DEV_URL set it runs against the stand-in instead, to try the command itself.
 */
const handle = process.env.BLUESKY_HANDLE;
const password = process.env.BLUESKY_APP_PASSWORD;
if (!handle || !password) {
  console.log('Set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD (an app password, never the main password). Nothing was posted.');
  process.exit(2);
}
const devUrl = process.env.BLUESKY_DEV_URL;
const connector = connectors(devUrl ? { bluesky: { handleLookupUrl: devUrl, plcUrl: `${devUrl}/plc` } } : {}).bluesky;
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };

let failed = 0;
const step = (name: string, ok: boolean, note = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
};
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${outcome.detail}`);

/** One line about an error, never its stack. The connector's messages hold the network's own words, never a password or a pass. */
const why = (error: unknown) => (error instanceof ConnectRefused ? `${error.problem}: ${error.message}` : error instanceof Error ? error.message : 'unknown');

let connected;
try {
  connected = await connector.connect!({ handle, password }, base);
} catch (error) {
  step('connect with the handle and the app password', false, why(error));
  console.log('\nNothing was posted.');
  process.exit(1);
}
const { account, secrets } = connected;
step('connect with the handle and the app password', true, `@${account.handle}, server ${new URL(account.serverUrl).host}`);
const ctx = { ...base, account, secrets };
const key = connector.newPostKey();
// Stopped with Ctrl-C: the test post is still deleted before the command ends.
process.once('SIGINT', () => {
  console.log('\nStopped. Deleting the test post…');
  void (connector.deletePost?.(ctx, key) ?? Promise.resolve())
    .then(() => console.log('Deleted. Nothing is left on Bluesky.'), () => console.log('Could not delete it. Delete the post starting "Builtiz live check" by hand on Bluesky.'))
    .finally(() => process.exit(130));
});
const text = `Builtiz live check ${new Date().toISOString()}. This post is deleted right away. https://builtiz.com #test`;
try {
  const prepared = await connector.prepare(ctx, { text });
  step('prepare (links, hashtags, link preview)', 'prepared' in prepared, 'prepared' in prepared ? `preview: ${'embed' in (prepared.prepared.record as object) ? 'yes' : 'no'}` : `${prepared.kind}: ${prepared.detail}`);
  if (!('prepared' in prepared)) throw new Error('prepare was refused');
  const first = await connector.publish(ctx, prepared.prepared, key);
  step('post once with a key Builtiz chose', first.kind === 'posted', said(first));
  step('read the post back by that key', (await connector.findPost(ctx, byKey(key))) !== 'absent');
  // What a used key answers is not in the network's documentation. Whatever it is, it must not be a second post,
  // and Builtiz must not read it as "failed, send again": unclear (to be checked) or refused are both safe.
  const second = await connector.publish(ctx, prepared.prepared, key);
  step('send the same key again: no second post, and not read as posted', second.kind === 'unknown' || second.kind === 'rejected', said(second));
  step('the post is still there, under its one key', (await connector.findPost(ctx, byKey(key))) !== 'absent');
  step('a key that was never used reads as absent', (await connector.findPost(ctx, byKey(connector.newPostKey()))) === 'absent');
  const { secrets: renewed } = renewalOf(await connector.refresh(account, secrets, base));
  step('renew the sign-in', Boolean(renewed.accessJwt && renewed.refreshJwt));
  ctx.secrets = renewed;
} catch (error) {
  step('the run stopped early', false, why(error));
} finally {
  try {
    await connector.deletePost?.(ctx, key);
    step('delete the test post', (await connector.findPost(ctx, byKey(key))) === 'absent');
  } catch (error) {
    step('delete the test post', false, `${why(error)}. Delete it by hand on Bluesky if it is there`);
  }
  await connector.signOut(account, ctx.secrets, base).catch(() => undefined);
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
