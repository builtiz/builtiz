import { classifyTelegramSend, connectors, hideBotToken, type HttpAnswer, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { liveCheckImages } from './live-check-images.js';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The Telegram live check: runs the Telegram connector against a real bot and a real channel or group, the way the
 * worker uses it, and prints what Telegram answers. It uses a Telegram account already connected in Builtiz (Social
 * accounts, Connect Telegram) and its stored bot token, which is never printed. Use a test channel of your own.
 *
 *   DATABASE_URL=… TOKEN_KEYS=… pnpm --filter @builtiz/api run telegram-live-check -- --post
 *
 * Without --post it only reads: the bot, the chat, the bot's rights there, and two sends Telegram refuses before
 * posting anything (no words; a chat that does not exist), to record their real answers. --post posts ONE short post
 * (a link, an emoji, line breaks and the characters Markdown and HTML would read), checks Telegram kept its words as
 * sent, looks for it among the bot's own updates (does a bot see its own posts? that decides whether a lost reply can
 * ever be settled by its words), then deletes it and deletes it again to record that answer. --length also posts two
 * long posts, 4,096 UTF-16 units of emoji and 4,096 characters with emoji, and deletes both: how Telegram counts.
 * --images, with --post, also posts ONE album of three pictures made on the spot, with a caption, as the worker sends a post with
 * images, then deletes each of its three messages.
 * --keep-seconds 60 waits a minute before deleting. SOCIAL_ACCOUNT_ID names the Telegram account to use, always: the
 * check never picks one by itself, so it cannot post in a chat nobody chose. With TELEGRAM_DEV_URL set it runs against
 * the stand-in instead.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const lengths = args.includes('--length');
const withImages = args.includes('--images');
const keepAt = args.indexOf('--keep-seconds');
const keepSeconds = keepAt >= 0 ? Math.min(Math.max(Number(args[keepAt + 1]) || 0, 0), 600) : 0;
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, TELEGRAM_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
if (!chosen) {
  console.log('Set SOCIAL_ACCOUNT_ID to the Telegram account to check (its id in Builtiz). Nothing was posted.');
  process.exit(2);
}
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('TELEGRAM_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${hideBotToken(note)})` : ''}`);
};
const info = (name: string, note: string) => console.log(`INFO  ${name}  (${hideBotToken(note)})`);
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${outcome.detail}`);
const read = (answer: HttpAnswer): { ok?: boolean; result?: any; error_code?: number; description?: string } => {
  try {
    return JSON.parse(answer.body.toString('utf8'));
  } catch {
    return {};
  }
};
const words = (answer: HttpAnswer) => `answered ${answer.status} ${read(answer).description ?? ''}`.trim();

const apiUrl = devUrl ?? 'https://api.telegram.org';
const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors(devUrl ? { telegram: { apiUrl: devUrl } } : {});
const networks: Networks = { keys, offered: ['telegram'], connectors: all, base, localServers: Boolean(devUrl) };
const connector = all.telegram;

/** The album as the worker prepares it: three pictures and a caption, as the one multipart body `prepare` builds. */
async function prepareImages(ctx: Parameters<typeof connector.prepare>[0], caption: string): Promise<{ method: string; bytes: Uint8Array; contentType: string }> {
  const prepared = await connector.prepare(ctx, { text: caption, media: await liveCheckImages(['image/jpeg', 'image/png', 'image/jpeg']) });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  const send = prepared.prepared.send as { method: string; bytes: Uint8Array; contentType: string } | undefined;
  if (!send) throw new Error('prepare built no album');
  return send;
}

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'telegram'), eq(socialAccounts.status, 'connected'), eq(socialAccounts.id, chosen)));
  if (rows.length !== 1) {
    console.log('No connected Telegram account has that SOCIAL_ACCOUNT_ID. Connect one in Builtiz first, or check the id. Nothing was posted.');
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Account: ${row.handle} (${row.id}), chat ${row.networkAccountId}.`);
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored bot token', Boolean(secrets?.botToken));
  if (!secrets?.botToken) throw new Error('no bot token is stored for this account');
  const token = secrets.botToken;
  const call = (method: string, json: unknown) => base.http.request({ method: 'POST', url: `${apiUrl}/bot${token}/${method}`, json, timeoutMs: 15_000, maxBytes: 1_000_000 });

  const me = await call('getMe', {});
  step('Telegram accepts the token', me.status === 200 && read(me).ok === true, `${words(me)}, the bot is @${read(me).result?.username ?? '?'}`);
  if (me.status !== 200) throw new Error('the token was refused: reconnect Telegram in Builtiz with a new token, then run this again');
  const botId = read(me).result?.id as number;
  const chat = await call('getChat', { chat_id: row.networkAccountId });
  const chatInfo = read(chat).result ?? {};
  step('the bot can see the chat', chat.status === 200, `${words(chat)}, a ${chatInfo.type ?? '?'}${chatInfo.username ? `, public as @${chatInfo.username}` : ', private'}`);
  const member = await call('getChatMember', { chat_id: row.networkAccountId, user_id: botId });
  const rights = read(member).result ?? {};
  step('the bot may post there', member.status === 200 && (chatInfo.type !== 'channel' || rights.can_post_messages === true), `${rights.status ?? '?'}, can_post_messages ${String(rights.can_post_messages)}`);

  // Two sends Telegram refuses before it posts anything: their real answers, for the table in docs/connectors.md.
  const empty = await call('sendMessage', { chat_id: row.networkAccountId, text: '' });
  info('a send with no words', `${words(empty)}; Builtiz reads it as ${classifyTelegramSend(empty, asNetworkAccount(row), new Date()).kind}`);
  const nowhere = await call('sendMessage', { chat_id: -1001, text: 'Builtiz live check: this chat does not exist.' });
  info('a send to a chat that does not exist', `${words(nowhere)}; Builtiz reads it as ${classifyTelegramSend(nowhere, asNetworkAccount(row), new Date()).kind}`);
  const webhook = await call('getWebhookInfo', {});
  info('the bot\'s webhook', read(webhook).result?.url ? 'set: another app reads its updates, so finding chats will not work' : 'none: Builtiz can read its updates');

  if (!posting) {
    console.log('Add --post to post one short post in this chat and delete it at once. Nothing was posted.');
    process.exit(0);
  }

  const ctx = { ...base, account: asNetworkAccount(row), secrets };
  const text = `  Builtiz live check ${new Date().toISOString()} 🚀\nIt is deleted right away. *not bold* _not italic_ <b>not bold</b> & https://builtiz.com\n\n`;
  const prepared = await connector.prepare(ctx, { text });
  if (!('prepared' in prepared)) throw new Error(`prepare was refused: ${prepared.detail}`);
  const whileSending = () => {
    console.log('\nStopped while posting. Look at the chat and delete the post starting "Builtiz live check" if it is there.');
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const before = await call('getUpdates', { limit: 100, timeout: 0 });
  const outcome = await connector.publish(ctx, prepared.prepared, connector.newPostKey());
  process.off('SIGINT', whileSending);
  step('post once', outcome.kind === 'posted', said(outcome));
  if (outcome.kind !== 'posted') {
    console.log(outcome.kind === 'unknown' ? '\nTelegram gave no clear answer. Look at the chat and delete the post starting "Builtiz live check" if it is there.' : '\nNothing was posted.');
  } else {
    const messageId = Number(outcome.externalId.split(':').pop());
    // The bot's own updates are the only place a bot can read a post back. When they hold it, they also say whether
    // Telegram kept the words as sent; when not, compare the post with the words above by eye.
    await sleep(3_000);
    const after = await call('getUpdates', { limit: 100, timeout: 0 });
    const seen = (read(after).result ?? []).find((update: any) => update.channel_post?.message_id === messageId || update.message?.message_id === messageId);
    info('does the bot see its own post in its updates?', after.status !== 200 ? words(after) : seen ? 'YES: a lost reply could be settled by its words' : 'no: a lost reply stays unclear');
    if (seen) {
      const kept = String(seen.channel_post?.text ?? seen.message?.text ?? '');
      info('Telegram kept the words', kept === text ? 'exactly as sent' : kept === text.trim() ? 'trimmed at both ends' : `changed: ${JSON.stringify(kept).slice(0, 200)}`);
    }
    if (before.status === 200 && read(before).result) info('updates before the post', `${read(before).result.length}`);
    if (keepSeconds > 0) {
      console.log(`The post stays ${keepSeconds} seconds before it is deleted: ${outcome.url || 'in the chat'}`);
      await sleep(keepSeconds * 1000);
    }
    try {
      await connector.deletePost!(ctx, outcome.externalId);
      step('delete the test post', true);
    } catch (error) {
      step('delete the test post', false, `${error instanceof Error ? error.message : 'unknown'}. Delete it by hand.`);
    }
    const again = await call('deleteMessage', { chat_id: row.networkAccountId, message_id: messageId });
    info('delete it again', words(again));
  }

  if (withImages) {
    const caption = `Builtiz live check ${new Date().toISOString()}: three pictures. They are deleted right away.`;
    // The body the connector builds in prepare, sent here as the connector sends it, so every message id of the
    // album is read from Telegram's own answer and deleted by it (an album's ids are not guessed).
    const send = await prepareImages(ctx, caption);
    const whileAlbum = () => {
      console.log('\nStopped while posting the album. Look at the chat and delete the three pictures of "Builtiz live check" if they are there.');
      process.exit(130);
    };
    process.once('SIGINT', whileAlbum);
    let answer: HttpAnswer | undefined;
    try {
      answer = await base.http.request({ method: 'POST', url: `${apiUrl}/bot${token}/${send.method}`, bytes: send.bytes, headers: { 'content-type': send.contentType }, timeoutMs: 60_000, maxBytes: 1_000_000 });
    } catch (error) {
      step('post one album of three pictures, once', false, `no answer: ${error instanceof Error ? error.message : 'unknown'}. Look at the chat and delete the three pictures if they are there`);
    }
    process.off('SIGINT', whileAlbum);
    if (answer) {
      const album = classifyTelegramSend(answer, asNetworkAccount(row), new Date());
      const ids = Array.isArray(read(answer).result) ? (read(answer).result as Array<{ message_id?: unknown }>).map((message) => message.message_id).filter((id): id is number => typeof id === 'number') : [];
      step('post one album of three pictures, once, answered with three messages', album.kind === 'posted' && ids.length === 3, `${said(album)}; ${ids.length} message ids`);
      if (album.kind === 'unknown') console.log('Telegram gave no clear answer. Look at the chat and delete the three pictures if they are there.');
      if (keepSeconds > 0 && ids.length > 0) {
        console.log(`The album stays ${keepSeconds} seconds before it is deleted: ${album.kind === 'posted' ? album.url || 'in the chat' : 'in the chat'}`);
        await sleep(keepSeconds * 1000);
      }
      for (const id of ids) {
        const gone = await call('deleteMessage', { chat_id: row.networkAccountId, message_id: id }).catch(() => undefined);
        step(`delete picture message ${id}`, gone?.status === 200, gone ? words(gone) : 'no answer: delete it by hand');
      }
    }
  }

  if (lengths) {
    // 2,048 emoji: 4,096 UTF-16 units, 2,048 characters. Then 4,096 characters of which some are emoji: over 4,096 units.
    const whileLong = () => {
      console.log('\nStopped while posting a long post. Look at the chat and delete any long post of rockets if it is there.');
      process.exit(130);
    };
    process.once('SIGINT', whileLong);
    for (const [name, long] of [
      ['4,096 UTF-16 units (2,048 emoji)', '🚀'.repeat(2048)],
      ['4,096 characters with emoji (4,196 UTF-16 units)', `${'🚀'.repeat(100)}${'a'.repeat(3996)}`],
    ] as const) {
      // As --post does: a send with no clear answer may have posted, so the person is told to look, and it fails.
      let sent: HttpAnswer;
      try {
        sent = await call('sendMessage', { chat_id: row.networkAccountId, text: long });
      } catch (error) {
        step(`a post of ${name}`, false, `no answer: ${error instanceof Error ? error.message : 'unknown'}. Look at the chat and delete it if it is there`);
        continue;
      }
      const id = read(sent).result?.message_id;
      if (sent.status === 200 && read(sent).ok === true && typeof id === 'number') {
        info(`a post of ${name}`, 'accepted');
        const gone = await call('deleteMessage', { chat_id: row.networkAccountId, message_id: id }).catch(() => undefined);
        if (!gone || gone.status !== 200) step(`delete the post of ${name}`, false, `${gone ? words(gone) : 'no answer'}. Delete it by hand`);
      } else if (sent.status >= 500 || sent.status === 200 || read(sent).ok !== false) {
        step(`a post of ${name}`, false, `${words(sent)}: unclear. Look at the chat and delete it if it is there`);
      } else {
        info(`a post of ${name}`, `refused, nothing posted: ${words(sent)}`);
      }
    }
    process.off('SIGINT', whileLong);
  }
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
