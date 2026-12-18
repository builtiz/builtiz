import { classifyDiscordAnswer, connectors, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { liveCheckImages } from './live-check-images.js';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The Discord live check: runs the Discord connector against a real channel, the way the worker uses it, and says
 * what real Discord answers. It uses a Discord channel already connected in Builtiz (Social accounts, Connect
 * Discord) and its stored webhook. It passed on the hosted copy on 8 Dec 2026 (docs/connectors.md); run it again after a change
 * to the connector or to Discord's answers.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… pnpm --filter @builtiz/api run discord-live-check -- --post
 *
 * Without --post it only checks that the webhook is there, for the channel Builtiz has, and posts nothing.
 * --post sends ONE message to the channel (pinging no one), reads it back by its id, deletes it, and checks it is gone.
 * --limits, once the one message posted, also sends 1,000 rockets (2,000 UTF-16 units: Discord must take them), 1,001
 * rockets (2,002 units: whether Discord takes them says how it counts) and 2,001 plain characters (Discord must refuse
 * them). Any of them Discord kept is deleted at once. It prints the limit headers Discord sends a webhook. A first
 * message that did not clearly post stops the run before any long one.
 * --images, once the one message posted, also sends ONE message with three pictures made on the spot (a JPEG, a PNG
 * and a GIF), reads back their types and descriptions in order, then deletes the message and checks it is gone.
 * --keep-seconds 60 waits before deleting, so the message can be seen. SOCIAL_ACCOUNT_ID names the channel: needed to
 * post on any database but this machine's, and when more than one is connected. With DISCORD_DEV_URL set it runs against the stand-in Discord instead.
 * A message whose answer is unclear is never sent again: the check stops and says so. The webhook is never printed.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post') || args.includes('--limits') || args.includes('--images');
const limits = args.includes('--limits');
const withImages = args.includes('--images');
const keepAt = args.indexOf('--keep-seconds');
const keepSeconds = keepAt >= 0 ? Math.min(Math.max(Number(args[keepAt + 1]) || 0, 0), 600) : 0;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, DISCORD_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('DISCORD_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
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
const info = (name: string, note: string) => console.log(`INFO  ${name}  (${note})`);
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : outcome.kind);
const api = devUrl ?? 'https://discord.com';

const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors(devUrl ? { discord: { authUrl: devUrl, apiUrl: devUrl } } : {});
const networks: Networks = { keys, offered: ['discord'], connectors: all, base };
const connector = all.discord;

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'discord'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(
      rows.length === 0
        ? 'No connected Discord channel was found. Connect one in Builtiz first. Nothing was posted.'
        : `${rows.length} Discord channels are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (${r.name || 'no name'})`).join(', ')}. Nothing was posted.`,
    );
    process.exit(2);
  }
  const row = rows[0]!;
  // On a database that is not this machine's, the channel is named, so a run never posts into someone else's channel.
  if (posting && !chosen && !/@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl)) {
    console.log(`Set SOCIAL_ACCOUNT_ID=${row.id} to post into "${row.name || 'this channel'}". Nothing was posted.`);
    process.exit(2);
  }
  console.log(`Channel: ${row.name || 'no name yet'} (${row.id}), Discord channel ${row.networkAccountId}.`);
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored webhook', Boolean(secrets?.webhookId && secrets.webhookToken && secrets.channelId === row.networkAccountId));
  if (!secrets?.guildId || failed) throw new Error('no matching webhook is stored for this channel');
  const guildId = secrets.guildId;
  const hook = `${api}/api/v10/webhooks/${secrets.webhookId}/${secrets.webhookToken}`;

  // Get Webhook with Token: what the worker's check reads. The webhook must still post to the channel Builtiz has.
  const got = await base.http.request({ method: 'GET', url: hook, timeoutMs: 10_000, maxBytes: 100_000 });
  const read = got.status === 200 ? (JSON.parse(got.body.toString('utf8')) as { channel_id?: string; guild_id?: string; application_id?: string }) : {};
  step('Discord has the webhook, for the same channel', got.status === 200 && read.channel_id === row.networkAccountId && read.guild_id === guildId, `answered ${got.status}`);
  if (failed) throw new Error('the webhook is missing or has moved: reconnect the channel in Builtiz, then run this again');
  await connector.refresh(asNetworkAccount(row), secrets, base);
  step("the worker's check accepts it", true);

  if (!posting) {
    console.log('Add --post to send one message to this channel, read it back and delete it. Nothing was posted.');
    process.exit(0);
  }

  const ctx = { ...base, account: asNetworkAccount(row), secrets };
  // A failed read must not strand a known test message. Only use the ID from the original send.
  const getMessage = (id: string) => base.http.request({ method: 'GET', url: `${hook}/messages/${id}`, timeoutMs: 10_000, maxBytes: 200_000 });
  const remove = async (id: string, label: string) => {
    let confirmed = false;
    try {
      await connector.deletePost!(ctx, id);
      const gone = await getMessage(id);
      // A missing webhook or an intermediary's 404 says nothing about the message.
      confirmed = gone.status === 404 && JSON.parse(gone.body.toString('utf8'))?.code === 10008;
    } catch {
      // Never include a webhook URL from the underlying error.
    }
    step(`delete ${label} and confirm it is gone`, confirmed, confirmed ? '' : 'Check the channel and delete the test message if it is there.');
  };
  const verify = async (posted: Extract<Outcome, { kind: 'posted' }>, text: string, media?: Awaited<ReturnType<typeof liveCheckImages>>) => {
    try {
      const back = await getMessage(posted.externalId);
      const message = back.status === 200 ? JSON.parse(back.body.toString('utf8')) as {
        id?: string; channel_id?: string; webhook_id?: string; content?: string; mentions?: unknown[]; mention_everyone?: boolean;
        attachments?: Array<{ description?: string; content_type?: string }>;
      } : null;
      const same = !posted.thenReconnect && message?.id === posted.externalId && message.channel_id === row.networkAccountId && message.webhook_id === secrets.webhookId;
      step('read the same message in the selected channel with the same words', same && message?.content === text, `answered ${back.status}`);
      step('it pinged no one', message?.mention_everyone === false && Array.isArray(message.mentions) && message.mentions.length === 0);
      if (media) {
        const held = message?.attachments;
        step('read all three pictures in order with their descriptions', Array.isArray(held) && held.length === media.length &&
          held.every((file, at) => file?.description === media[at]!.description && file?.content_type === media[at]!.contentType));
      }
      if (!failed && keepSeconds > 0) {
        console.log(`The message stays ${keepSeconds} seconds before it is deleted: ${posted.url}`);
        await sleep(keepSeconds * 1000);
      }
    } catch {
      step('read the test message back', false, 'No usable answer from Discord.');
    } finally {
      await remove(posted.externalId, media ? 'the message of pictures' : 'the text message');
    }
  };
  const text = `Builtiz live check ${new Date().toISOString()}. This message is deleted right away. @everyone is not pinged.`;
  const prepared = await connector.prepare(ctx, { text });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  const whileSending = () => {
    console.log('\nStopped while posting. Look at the channel and delete the message starting "Builtiz live check" if it is there.');
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const outcome = await connector.publish(ctx, prepared.prepared, connector.newPostKey());
  process.off('SIGINT', whileSending);
  step('post once, with its address', outcome.kind === 'posted', said(outcome));
  if (outcome.kind !== 'posted') {
    console.log(
      outcome.kind === 'unknown'
        ? '\nDiscord gave no clear answer. The message is not sent again. Look at the channel and delete the message starting "Builtiz live check" if it is there.'
        : '\nNothing was posted.',
    );
    console.log('The run stops here. No more messages will be sent.');
  } else {
    await verify(outcome, text);
  }

  if (withImages && !failed) {
    const media = await liveCheckImages(['image/jpeg', 'image/png', 'image/gif']);
    const caption = `Builtiz live check ${new Date().toISOString()}: three pictures. Deleted right away.`;
    const ready = await connector.prepare(ctx, { text: caption, media });
    if (!('prepared' in ready)) throw new Error(`prepare was refused: ${ready.detail}`);
    const whilePictures = () => {
      console.log('\nStopped while posting the pictures. Look at the channel and delete the message of three pictures if it is there.');
      process.exit(130);
    };
    process.once('SIGINT', whilePictures);
    const pictures = await connector.publish(ctx, ready.prepared, connector.newPostKey());
    process.off('SIGINT', whilePictures);
    step('post one message with three pictures, once', pictures.kind === 'posted', said(pictures));
    if (pictures.kind === 'posted') {
      await verify(pictures, caption, media);
    } else if (pictures.kind === 'unknown') {
      console.log('Discord gave no clear answer. Look at the channel and delete the message of three pictures if it is there.');
    }
  }

  if (limits && !failed) {
    console.log('If this stops early, delete any message of rockets or of "a" in the channel by hand.');
    /** One long send. A message Discord kept is deleted at once, whatever the step expected, and said if it could not be. */
    const sendLong = async (name: string, content: string) => {
      const answer = await base.http.request({ method: 'POST', url: `${hook}?wait=true`, json: { content, allowed_mentions: { parse: [] } }, timeoutMs: 20_000, maxBytes: 200_000 });
      const receipt = classifyDiscordAnswer(answer, { guildId, channelId: row.networkAccountId }, new Date());
      if (receipt.kind === 'posted') {
        await remove(receipt.externalId, `the message of ${name}`);
        if (failed || receipt.thenReconnect) throw new Error('Check the channel before another send.');
      } else if (answer.status !== 400 || receipt.kind !== 'rejected' || receipt.problem !== 'too_long') {
        throw new Error('No clear answer. Check the channel for a test message before another send.');
      }
      return answer;
    };
    // 1,000 rockets: 2,000 as Builtiz counts (UTF-16), 1,000 as a person sees them. Discord must take it.
    const fits = await sendLong('1,000 rockets', '🚀'.repeat(1000));
    const headers = Object.entries(fits.headers).filter(([name, value]) => ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-ratelimit-reset-after'].includes(name) && /^\d+(?:\.\d+)?$/.test(value)).map(([name, value]) => `${name}=${value}`).join(' ');
    console.log(`Limit headers on a webhook send: ${headers || 'none'}`);
    step('2,000 as Builtiz counts, with emoji: Discord takes it', fits.status === 200, `answered ${fits.status}`);
    if (failed) throw new Error('The first length check failed.');
    // 1,001 rockets: 2,002 UTF-16 units, 1,001 characters. Whether Discord takes it says how Discord counts: by
    // characters (it takes it, and Builtiz's count is safe but strict) or by UTF-16 units (it refuses).
    const rockets = await sendLong('1,001 rockets', '🚀'.repeat(1001));
    info('1,001 rockets (2,002 UTF-16 units)', rockets.status === 200 ? 'Discord takes it: it counts characters, not UTF-16 units' : 'Discord refuses this length');
    const over = await sendLong('2,001 "a"', 'a'.repeat(2001));
    step('2,001 plain characters: Discord refuses, nothing kept', over.status === 400, `answered ${over.status}`);
  }
} catch {
  // Request and parsing errors can include the webhook URL or a response body.
  step('the run stopped early', false, posting ? 'Check the channel for any remaining test messages.' : 'Check the connection in Builtiz.');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
