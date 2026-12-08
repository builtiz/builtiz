import { connectors as realConnectors, type Connector } from '@builtiz/connectors';
import { startTelegramStandIn, type TelegramStandIn, type TelegramStandInBot, type TelegramStandInChat } from '@builtiz/connectors/testing';
import { posts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { createNetworks } from '../src/networks/networks.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * Telegram, against a stand-in Bot API (`packages/connectors/src/testing/telegram-stand-in.ts`): the shared suite,
 * then connecting through the API with the person's own bot, and that the bot's token is never shown or kept in the
 * clear.
 */

/** Telegram for the shared suite: the person pastes their bot's token; a lost reply cannot be checked. */
async function telegramHarness(): Promise<Harness> {
  const stand = await startTelegramStandIn();
  const bot = stand.addBot('builder_bot');
  const chat = stand.addChat({ type: 'channel', title: 'Builder news', username: 'builder_news' });
  stand.addAdmin(bot, chat);
  const real = realConnectors({ telegram: { apiUrl: stand.url } }).telegram;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  let refreshes = 0;
  const connector: Connector = { ...real, refresh: async (...args) => ((refreshes += 1), real.refresh(...args)) };
  return {
    network: 'telegram',
    connector,
    // Each sign-in pastes a new token, as a person does who replaced it in BotFather: the stored sign-in changes.
    signIn: () => real.connect!({ handle: '@builder_news', password: stand.replaceToken(bot) }, base),
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'kicked' : step))),
    // A bot token does not end with time; this is a 401 from Telegram once, after which the token still works.
    expirePass: () => stand.next('expired'),
    // The person replaced the token in BotFather: every check refuses it.
    endSignIn: () => void stand.replaceToken(bot),
    creates: () => stand.sends,
    refreshes: () => refreshes,
    records: ({ text }) => stand.messagesIn(chat.id, text),
    close: () => stand.close(),
  };
}

describeConnector('Telegram', telegramHarness);

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: TelegramStandIn;
let bot: TelegramStandInBot;
let news: TelegramStandInChat;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startTelegramStandIn();
  api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url }) });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
  bot = stand.addBot(`bot_${Math.random().toString(36).slice(2, 8)}`);
  news = stand.addChat({ type: 'channel', title: 'Builtiz news', username: `news_${Math.random().toString(36).slice(2, 8)}` });
  stand.addAdmin(bot, news);
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

const secretPart = (token: string) => token.split(':')[1]!;

describe('connecting Telegram through the API', () => {
  it('is offered with no app values of ours', () => {
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).offered).toContain('telegram');
  });

  it('connects a channel by its @name with the bot token, stored encrypted, and never answers the token', async () => {
    const person = await api.person();
    const answer = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    expect(answer.body.account).toMatchObject({ network: 'telegram', handle: news.username, name: 'Builtiz news', state: 'connected', signInEndsAt: null });
    expect(JSON.stringify(answer.body)).not.toContain(secretPart(bot.token));
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, answer.body.account.id));
    expect(row).toMatchObject({ networkAccountId: String(news.id), serverUrl: stand.url });
    const [secrets] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, row!.id));
    expect(JSON.stringify(secrets)).not.toContain(secretPart(bot.token));
  });

  it('refuses in plain words: a token Telegram does not know, a chat the bot is not in, a bot that may not post, nothing sent', async () => {
    const person = await api.person();
    const unknown = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: `${bot.id}:${'z'.repeat(35)}` }).expect(400);
    expect(unknown.body).toMatchObject({ problem: 'bot_token_refused', message: expect.stringContaining('Nothing was connected.') });
    const missing = await person.agent.post('/api/social-accounts/telegram').send({ handle: '@not_this_one', botToken: bot.token }).expect(400);
    expect(missing.body.problem).toBe('chat_not_found');
    const quiet = stand.addChat({ type: 'channel', title: 'Quiet', username: `quiet_${Math.random().toString(36).slice(2, 8)}` });
    stand.addAdmin(bot, quiet, { canPost: false });
    expect((await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${quiet.username}`, botToken: bot.token }).expect(400)).body.problem).toBe('bot_cannot_post');
    expect((await person.agent.post('/api/social-accounts/telegram').send({ handle: '', botToken: bot.token }).expect(400)).body.problem).toBe('chat_shape');
    expect((await person.agent.post('/api/social-accounts/telegram').send({ handle: '@x_channel' }).expect(400)).body.problem).toBe('bot_token_refused');
    expect(await handle.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it('lists the chats a bot was added to, for the person to pick, and connects a private one by its id', async () => {
    const person = await api.person();
    const team = stand.addChat({ type: 'supergroup', title: 'Team', username: null });
    stand.addAdmin(bot, team);
    const found = await person.agent.post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(200);
    expect(found.body.chats).toEqual([
      { id: String(team.id), title: 'Team', username: null, kind: 'group' },
      { id: String(news.id), title: 'Builtiz news', username: news.username, kind: 'channel' },
    ]);
    const connected = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(team.id), botToken: bot.token }).expect(200);
    expect(connected.body.account).toMatchObject({ handle: '', name: 'Team' });
    stand.setWebhook(bot);
    expect((await person.agent.post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(400)).body.problem).toBe('bot_in_use');
  });

  it('is for signed-in people only', async () => {
    await api.browser().post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(401);
  });

  it('reconnects an account by its id in Builtiz with a new token, and only the person\'s own', async () => {
    const person = await api.person();
    const first = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    const id = first.body.account.id as string;
    const fresh = stand.replaceToken(bot);
    const again = await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: id, botToken: fresh }).expect(200);
    expect(again.body.account.id).toBe(id);
    const other = await api.person();
    await other.agent.post('/api/social-accounts/telegram').send({ socialAccountId: id, botToken: fresh }).expect(404);
  });

  it('writes no token in a log line, even when Telegram cannot be reached', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    try {
      const person = await api.person();
      await person.agent.post('/api/social-accounts/telegram').send({ handle: '@nobody_here', botToken: bot.token }).expect(400);
      await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: `${bot.id}:${'q'.repeat(35)}` }).expect(400);
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(lines.join('\n')).not.toContain(secretPart(bot.token));
    expect(lines.join('\n')).not.toContain('q'.repeat(35));
  });
});
