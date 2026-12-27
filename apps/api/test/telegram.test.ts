import { randomUUID } from 'node:crypto';
import { connectors as realConnectors, type Connector, type Content, type ContentMedia, type Outcome, type Prepared } from '@builtiz/connectors';
import { startTelegramStandIn, type TelegramStandIn, type TelegramStandInBot, type TelegramStandInChat } from '@builtiz/connectors/testing';
import { posts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { animatedGif } from './animated-gif.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { needsReconnectingEmail } from '../src/networks/reconnect-email.js';
import { publishPost, sendClaimed, type PublisherDeps } from '../src/publisher.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, seedInFlight, seedPost, testApp, testDatabaseUrl, TEST_PASSWORD, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/** The same person, signed in on another copy of the API (the same database). */
async function signedInOn(app: TestApp, email: string) {
  const agent = app.browser();
  await agent.post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD }).expect(200);
  return agent;
}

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
    images: {
      inCreate: true,
      // The photos Telegram stored, an album's each.
      uploads: () => stand.messages.filter((message) => message.file && !message.deleted).length,
      // Telegram shows no descriptions: an empty one for each photo of the post's album (or its one photo).
      descriptions: ({ text }) => {
        const first = stand.messages.find((message) => message.chatId === chat.id && !message.deleted && message.text === text && message.file);
        if (!first) return undefined;
        const album = first.mediaGroupId ? stand.messages.filter((message) => message.mediaGroupId === first.mediaGroupId && !message.deleted) : [first];
        return album.map(() => '');
      },
      refuseNextImage: () => stand.next('photo_too_big'),
    },
    close: () => stand.close(),
  };
}

describeConnector('Telegram', telegramHarness, { images: true });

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
  api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url, TELEGRAM_OFFERED: 'on' }) });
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

describe('the email when a Telegram account needs reconnecting', () => {
  it("asks for the bot to be an admin again and its key, in Builtiz's words, never an app password or a sign-in page", () => {
    const mail = needsReconnectingEmail({ to: 'a@b.test', network: 'telegram', handle: 'builtiz_news', cannotPost: false, onHold: 1, at: new Date('2026-12-08T10:00:00Z'), timeZone: 'Asia/Kolkata', link: 'https://app.builtiz.test/x' });
    expect(mail.subject).toBe('Telegram needs reconnecting');
    expect(mail.text).toContain('@builtiz_news');
    expect(mail.text).toContain('Check on Telegram that Builtiz may still post where it posts. Then reconnect it in Builtiz, and follow the steps it shows:');
    expect(mail.text).not.toMatch(/app password|sign in on Telegram/i);
    // Telegram's own words stay in its connect form: an email says neither.
    expect(mail.text).not.toMatch(/token|channel|\bbot\b|admin|BotFather/i);
    const privateChat = needsReconnectingEmail({ to: 'a@b.test', network: 'telegram', handle: '', name: 'Team notes', cannotPost: false, onHold: 0, at: new Date('2026-12-08T10:00:00Z'), timeZone: null, link: 'https://x.test' });
    expect(privateChat.text).toContain('Team notes');
    expect(privateChat.text).not.toContain('@');
  });
});

describe('connecting Telegram through the API', () => {
  it('is offered with no app values of ours, only once TELEGRAM_OFFERED is on', () => {
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).offered).not.toContain('telegram');
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_OFFERED: 'yes' }).offered).not.toContain('telegram');
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_OFFERED: 'on' }).offered).toContain('telegram');
  });

  it('while not offered, takes no new Telegram account, and still reconnects one already here', async () => {
    const person = await api.person();
    const first = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    const closed = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url }) });
    try {
      const other = await closed.person();
      expect((await other.agent.get('/api/social-accounts').expect(200)).body.offered).not.toContain('telegram');
      await other.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(404);
      await other.agent.post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(404);
      // The same person on the closed copy: their account is still theirs to reconnect.
      const again = await (await signedInOn(closed, person.email)).post('/api/social-accounts/telegram').send({ socialAccountId: first.body.account.id, botToken: bot.token }).expect(200);
      expect(again.body.account.id).toBe(first.body.account.id);
    } finally {
      await closed.close();
    }
  });

  it('says how long Telegram asked Builtiz to wait', async () => {
    const person = await api.person();
    const busy = await testApp(handle, queue, {
      networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url, TELEGRAM_OFFERED: 'on' }, {
        request: async () => ({ status: 429, headers: {}, body: Buffer.from(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 140', parameters: { retry_after: 140 } })) }),
      }),
    });
    try {
      const asked = await signedInOn(busy, person.email);
      const answer = await asked.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(400);
      expect(answer.body).toMatchObject({ problem: 'limited', retryAfter: 140, message: 'Telegram asked Builtiz to wait. Nothing was connected. Try again in 3 minutes.' });
      const chats = await asked.post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(400);
      expect(chats.body).toMatchObject({ problem: 'limited', retryAfter: 140 });
    } finally {
      await busy.close();
    }
  });

  it('connects a channel by its @name with the bot token, stored encrypted, and never answers the token', async () => {
    const person = await api.person();
    const answer = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    expect(answer.body.account).toMatchObject({ network: 'telegram', handle: news.username, name: 'Builtiz news', state: 'connected', signInEndsAt: null });
    expect(answer.body.account.permissions).toEqual({ posting: 'checked_at_connect', destinationOnly: true, verified: ['publish'], verifiedAt: expect.any(String) });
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
    const cannotPost = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${quiet.username}`, botToken: bot.token }).expect(400);
    expect(cannotPost.body).toMatchObject({
      problem: 'bot_cannot_post',
      message: expect.stringContaining('For a channel, make it an admin with "Post messages" on.'),
    });
    expect(cannotPost.body.message).toContain('For a group, give the bot permission to send messages. If members cannot send messages, make the bot an admin.');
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

  it('appends concurrent private chats after existing names even if the clock went back', async () => {
    const person = await api.person();
    const [prior] = await handle.db.insert(socialAccounts).values({
      accountId: person.accountId, network: 'telegram', networkAccountId: '-1000000000001',
      handle: '', name: 'Café team', createdAt: sql`now() + interval '1 minute'`,
    }).returning();
    const connect = (title: string) => {
      const chat = stand.addChat({ type: 'supergroup', title, username: null });
      stand.addAdmin(bot, chat);
      return person.agent.post('/api/social-accounts/telegram').send({ handle: String(chat.id), botToken: bot.token }).expect(200);
    };
    await Promise.all([connect('Cafe\u0301 team'), connect('Café\u00a0te\u200baｍ\u2060')]);
    const rows = await handle.db.select().from(socialAccounts)
      .where(eq(socialAccounts.accountId, person.accountId)).orderBy(socialAccounts.createdAt);
    expect(rows[0]!.id).toBe(prior!.id);
    expect(new Set(rows.map(row => row.createdAt.getTime())).size).toBe(3);
    const listed = await person.agent.get('/api/social-accounts').expect(200);
    rows.forEach((row, i) => expect(listed.body.accounts).toContainEqual(expect.objectContaining({
      id: row.id, name: row.name + ' · Chat ' + (i + 1),
    })));
  });

  it('keeps a private label on reconnect while Telegram’s title changes', async () => {
    const person = await api.person();
    const chat = stand.addChat({ type: 'supergroup', title: 'Sunday volunteers', username: null });
    stand.addAdmin(bot, chat);
    const first = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(chat.id), botToken: bot.token }).expect(200);
    const id = first.body.account.id;
    await person.agent.put(`/api/social-accounts/${id}/name`).send({ name: 'West branch' }).expect(200);
    chat.title = 'Sunday help desk';
    const again = await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: id, botToken: bot.token }).expect(200);
    expect(again.body.account).toMatchObject({ id, name: 'West branch', telegramLabel: 'West branch', telegramChatTitle: 'Sunday help desk' });
  });

  it('records plain member posting permission only after Telegram confirms the group allows it', async () => {
    const person = await api.person();
    const group = stand.addChat({ type: 'supergroup', title: 'Team without a posting flag', username: null, membersMaySend: null });
    stand.addMember(bot, group);
    const first = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(group.id), botToken: bot.token }).expect(200);
    expect(first.body.account.permissions).toEqual({ posting: 'requested_at_connect', destinationOnly: true });

    group.membersMaySend = true;
    const again = await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: first.body.account.id, botToken: bot.token }).expect(200);
    expect(again.body.account.permissions).toEqual({
      posting: 'checked_at_connect',
      destinationOnly: true,
      verified: ['publish'],
      verifiedAt: expect.any(String),
    });
  });

  it('lets two people connect the same channel, each with their own bot, as two accounts that never touch', async () => {
    const first = await api.person();
    const second = await api.person();
    const otherBot = stand.addBot(`bot_${Math.random().toString(36).slice(2, 8)}`);
    stand.addAdmin(otherBot, news);
    const one = await first.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    const two = await second.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: otherBot.token }).expect(200);
    expect(one.body.account.id).not.toBe(two.body.account.id);
    expect((await first.agent.get('/api/social-accounts').expect(200)).body.accounts.map((row: { id: string }) => row.id)).toEqual([one.body.account.id]);
    expect((await second.agent.get('/api/social-accounts').expect(200)).body.accounts.map((row: { id: string }) => row.id)).toEqual([two.body.account.id]);
    // Neither can reconnect the other's, and each keeps its own bot's token.
    await second.agent.post('/api/social-accounts/telegram').send({ socialAccountId: one.body.account.id, botToken: otherBot.token }).expect(404);
    const rows = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.networkAccountId, String(news.id)));
    expect(rows).toHaveLength(2);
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
    const keep = (...args: unknown[]) => void lines.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg))).join(' '));
    const spies = (['log', 'warn', 'error', 'info'] as const).map((level) => vi.spyOn(console, level).mockImplementation(keep));
    // An API whose Telegram never answers: nothing listens on this port.
    const down = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: 'http://127.0.0.1:65530', TELEGRAM_OFFERED: 'on' }) });
    try {
      const person = await api.person();
      await person.agent.post('/api/social-accounts/telegram').send({ handle: '@nobody_here', botToken: bot.token }).expect(400);
      await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: `${bot.id}:${'q'.repeat(35)}` }).expect(400);
      const unreachable = await down.person();
      const answer = await unreachable.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(400);
      expect(answer.body.problem).toBe('network_unreachable');
      const chats = await unreachable.agent.post('/api/social-accounts/telegram/chats').send({ botToken: bot.token }).expect(400);
      expect(JSON.stringify([answer.body, chats.body])).not.toContain(secretPart(bot.token));
    } finally {
      for (const spy of spies) spy.mockRestore();
      await down.close();
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(secretPart(bot.token));
    expect(lines.join('\n')).not.toContain('q'.repeat(35));
  });
});

describe('a Telegram group that became a supergroup', () => {
  const networks = () => createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url, TELEGRAM_OFFERED: 'on' });
  const deps = (): PublisherDeps => ({ db: handle.db, network: networkRouter(handle.db, networks(), new FakeNetwork()), queue });
  const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
  const account = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;

  async function connectedGroup(options: { keepBot?: boolean } = {}) {
    const person = await api.person();
    const small = stand.addChat({ type: 'group', title: 'Small team', username: null });
    stand.addAdmin(bot, small);
    const connected = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(small.id), botToken: bot.token }).expect(200);
    // In a group the bot is the sender, and the preview says so.
    expect(connected.body.account).toMatchObject({ networkAccountId: String(small.id), senderName: bot.username });
    const social = await account(connected.body.account.id);
    const post = await seedPost(handle, { text: 'Shipped the new release', publishAt: new Date(Date.now() - 1_000), accountId: social.accountId, socialAccountId: social.id, network: 'telegram' });
    const big = stand.upgrade(small, options);
    return { person, small, big, social, post };
  }

  it('follows the new id when the bot may post there, and the post goes once, at its next try', async () => {
    const { person, small, big, social, post } = await connectedGroup();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps(), post.id)).toBe('not_sent');
      const moved = log.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('moved at the network'));
      expect(moved).toEqual(['[publish] social account moved at the network; private details omitted']);
      for (const privateValue of [post.id, social.id, String(small.id), String(big.id)]) {
        expect(JSON.stringify(moved)).not.toContain(privateValue);
      }
    } finally {
      log.mockRestore();
    }
    expect(stand.messagesIn(big.id) + stand.messagesIn(small.id)).toBe(0);
    expect(await account(social.id)).toMatchObject({ networkAccountId: String(big.id), status: 'connected' });
    expect(await row(post.id)).toMatchObject({ status: 'scheduled' });
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, post.id));
    expect(await publishPost(deps(), post.id)).toBe('posted');
    expect(stand.messagesIn(big.id, 'Shipped the new release')).toBe(1);
    expect(stand.messagesIn(small.id)).toBe(0);
    const listed = (await person.agent.get('/api/social-accounts').expect(200)).body;
    expect(listed.accounts[0].recentPostUrl).toBe((await row(post.id)).url);
    expect(listed.accounts[0].recentPostUrl).toContain('https://t.me/c/' + String(big.id).slice(4) + '/');
  });

  it('asks for a reconnect when the bot was left out of the supergroup, with nothing posted', async () => {
    const { small, big, social, post } = await connectedGroup({ keepBot: false });
    expect(await publishPost(deps(), post.id)).toBe('on_hold');
    expect(stand.messagesIn(big.id) + stand.messagesIn(small.id)).toBe(0);
    expect(await account(social.id)).toMatchObject({ status: 'needs_reconnecting', networkAccountId: social.networkAccountId });
  });

  it('asks for a reconnect when the supergroup is already another account here, never doubling it', async () => {
    const { person, big, social, post } = await connectedGroup();
    const there = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(big.id), botToken: bot.token }).expect(200);
    expect(there.body.account.id).not.toBe(social.id);
    expect(await publishPost(deps(), post.id)).toBe('on_hold');
    expect(await account(social.id)).toMatchObject({ status: 'needs_reconnecting', networkAccountId: social.networkAccountId });
    expect(stand.messagesIn(big.id)).toBe(0);
  });

  it('a reconnect of the old account, when the new id is already another account here, leaves one account with the waiting post', async () => {
    const { person, big, social, post } = await connectedGroup();
    const there = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(big.id), botToken: bot.token }).expect(200);
    expect(await publishPost(deps(), post.id)).toBe('on_hold');
    const again = await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }).expect(200);
    expect(again.body.account).toMatchObject({ id: there.body.account.id, state: 'connected' });
    expect(await account(social.id)).toMatchObject({ status: 'disconnected' });
    // The post waits on the account that is connected now: its time passed, so it waits for the person, never lost.
    expect(await row(post.id)).toMatchObject({ socialAccountId: there.body.account.id, status: 'on_hold' });
    expect((await person.agent.get('/api/social-accounts').expect(200)).body.accounts.filter((a: { state: string }) => a.state === 'connected')).toHaveLength(1);
    expect(stand.messagesIn(big.id)).toBe(0);
  });

  it('two sends that find the move at once move the account once, and each post goes once', async () => {
    const { big, social, post } = await connectedGroup();
    const second = await seedPost(handle, { text: 'And the changelog', publishAt: new Date(Date.now() - 1_000), accountId: social.accountId, socialAccountId: social.id, network: 'telegram' });
    // The first to find the move moves it; the other either found it too (not_sent) or read the account once it had
    // moved, and posted to the new id at once. Either way nothing went to the old id, and nothing went twice.
    const attempts = await Promise.all([post.id, second.id].map(id => seedInFlight(handle, id)));
    const first = await Promise.all(attempts.map(attempt => sendClaimed(deps(), attempt)));
    expect(first).toContain('not_sent');
    for (const result of first) expect(['not_sent', 'posted']).toContain(result);
    expect(await account(social.id)).toMatchObject({ networkAccountId: String(big.id), status: 'connected' });
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.accountId, social.accountId));
    // Retries pass through today's ordered claims, including the tie-break for a shared due time.
    const ordered = [post, second].sort((a, b) => a.publishAt.getTime() - b.publishAt.getTime() || a.id.localeCompare(b.id));
    for (const { id } of ordered) {
      if ((await row(id)).status !== 'posted') expect(await publishPost(deps(), id)).toBe('posted');
      expect((await row(id)).status).toBe('posted');
    }
    expect(stand.messagesIn(big.id, 'Shipped the new release')).toBe(1);
    expect(stand.messagesIn(big.id, 'And the changelog')).toBe(1);
  });

  it('a send that moves the account while the new id is being connected never breaks: one account per id, nothing posted', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { person, big, small, social, post } = await connectedGroup();
      const [sent, connected] = await Promise.all([
        publishPost(deps(), post.id),
        person.agent.post('/api/social-accounts/telegram').send({ handle: String(big.id), botToken: bot.token }),
      ]);
      expect(['not_sent', 'on_hold']).toContain(sent);
      expect(connected.status).toBe(200);
      const rows = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, social.accountId));
      expect(new Set(rows.map((r) => r.networkAccountId)).size).toBe(rows.length);
      expect(stand.messagesIn(big.id) + stand.messagesIn(small.id)).toBe(0);
    }
  });

  /**
   * Forces the race a test cannot time: the next write that changes a social account's id fails as if a connect of the
   * new id had taken it first (the unique index), once. A sequence counts, since a rolled-back delete would not.
   */
  async function breakNextMove<T>(run: () => Promise<T>): Promise<T> {
    await handle.pool.query(`
      drop sequence if exists test_break_seq;
      create sequence test_break_seq;
      create or replace function test_break_move() returns trigger language plpgsql as $$
      begin
        if new.network_account_id is distinct from old.network_account_id and nextval('test_break_seq') = 1 then
          raise unique_violation using constraint = 'social_accounts_account_network_idx', message = 'forced by the test';
        end if;
        return new;
      end $$;
      drop trigger if exists test_break_move on social_accounts;
      create trigger test_break_move before update on social_accounts for each row execute function test_break_move();`);
    try {
      return await run();
    } finally {
      await handle.pool.query('drop trigger if exists test_break_move on social_accounts; drop function if exists test_break_move(); drop sequence if exists test_break_seq;');
    }
  }

  it('a send whose move loses to a connect of the new id is not_sent, never unclear, and goes at its next try', async () => {
    const { big, social, post } = await connectedGroup();
    expect(await breakNextMove(() => publishPost(deps(), post.id))).toBe('not_sent');
    expect(await row(post.id)).toMatchObject({ status: 'scheduled', lastError: 'the new id was connected meanwhile' });
    expect(await account(social.id)).toMatchObject({ networkAccountId: social.networkAccountId, status: 'connected' });
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, post.id));
    expect(await publishPost(deps(), post.id)).toBe('not_sent');
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, post.id));
    expect(await publishPost(deps(), post.id)).toBe('posted');
    expect(stand.messagesIn(big.id, 'Shipped the new release')).toBe(1);
  });

  it('a reconnect whose move loses to a connect of the new id is written again, and still lands on the same account', async () => {
    const { person, big, social } = await connectedGroup();
    const again = await breakNextMove(() => person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }));
    expect(again.status).toBe(200);
    expect(again.body.account).toMatchObject({ id: social.id, networkAccountId: String(big.id) });
  });

  it('merging the two accounts moves posts being sent or checked too, never leaving one on the disconnected account', async () => {
    const { person, big, social, post } = await connectedGroup();
    const checking = await seedPost(handle, { text: 'Was this posted?', publishAt: new Date(Date.now() - 60_000), accountId: social.accountId, socialAccountId: social.id, network: 'telegram', status: 'unconfirmed' });
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const there = await person.agent.post('/api/social-accounts/telegram').send({ handle: String(big.id), botToken: bot.token }).expect(200);
    // Not merged yet: connecting the new id on its own leaves the old account as it was.
    expect(await row(post.id)).toMatchObject({ socialAccountId: social.id });
    await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }).expect(200);
    expect(await account(social.id)).toMatchObject({ status: 'disconnected' });
    expect(await row(post.id)).toMatchObject({ socialAccountId: there.body.account.id, status: 'publishing' });
    expect(await row(checking.id)).toMatchObject({ socialAccountId: there.body.account.id, status: 'unconfirmed' });
  });

  it('while Telegram is not offered, a disconnected account cannot be reconnected: that would be a new connect', async () => {
    const { person, social } = await connectedGroup();
    await person.agent.delete(`/api/social-accounts/${social.id}`).expect(200);
    const closed = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url }) });
    try {
      const agent = await signedInOn(closed, person.email);
      await agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }).expect(404);
    } finally {
      await closed.close();
    }
    // Offered, the same reconnect works.
    await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }).expect(200);
  });

  it('a reconnect, or connecting the old id again, moves the same account to the new id', async () => {
    const { person, big, social } = await connectedGroup();
    const again = await person.agent.post('/api/social-accounts/telegram').send({ socialAccountId: social.id, botToken: bot.token }).expect(200);
    expect(again.body.account).toMatchObject({ id: social.id, networkAccountId: String(big.id) });
    const second = await connectedGroup();
    const typed = await second.person.agent.post('/api/social-accounts/telegram').send({ handle: String(second.small.id), botToken: bot.token }).expect(200);
    expect(typed.body.account.id).toBe(second.social.id);
    const rows = await handle.db.select().from(socialAccounts).where(and(eq(socialAccounts.accountId, second.social.accountId), eq(socialAccounts.network, 'telegram')));
    expect(rows.map((r) => r.networkAccountId)).toEqual([String(second.big.id)]);
  });
});

describe('bold and italic on Telegram (Register 13 Dec, 51)', () => {
  const networks = () => createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url, TELEGRAM_OFFERED: 'on' });
  const deps = (): PublisherDeps => ({ db: handle.db, network: networkRouter(handle.db, networks(), new FakeNetwork()), queue });
  const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  async function draftOn(text: string, change: Record<string, unknown>) {
    const person = await api.person();
    const connected = await person.agent.post('/api/social-accounts/telegram').send({ handle: `@${news.username}`, botToken: bot.token }).expect(200);
    const created = await person.agent.post('/api/drafts').send({ text: '' }).expect(201);
    const saved = await person.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, text, ...change }).expect(200);
    return { person, socialAccountId: connected.body.account.id as string, draft: saved.body };
  }

  async function scheduleAndSend(person: Awaited<ReturnType<typeof api.person>>, draft: { id: string; revision: number }, socialAccountId: string) {
    const scheduled = await person.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: new Date(Date.now() + 120_000).toISOString(), socialAccountIds: [socialAccountId] })
      .expect(201);
    const postId = scheduled.body.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    expect(await publishPost(deps(), postId)).toBe('posted');
    return postId;
  }

  it('words the person formatted are saved as formatted, copied to the post, and sent without marks with entities', async () => {
    const { person, socialAccountId, draft } = await draftOn('🚀 **Shipped** v2', { formatted: true });
    expect(draft.formatted).toBe(true);
    // A later save without the flag keeps it: it is set once, by the first press.
    const again = await person.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, text: '🚀 **Shipped** *v2*' }).expect(200);
    expect(again.body.formatted).toBe(true);
    const postId = await scheduleAndSend(person, again.body, socialAccountId);
    expect(await row(postId)).toMatchObject({ formatted: true, text: '🚀 **Shipped** *v2*' });
    const sent = stand.messages.find((message) => message.chatId === news.id)!;
    expect(sent.text).toBe('🚀 Shipped v2');
    expect(sent.entities).toEqual([
      { type: 'bold', offset: 3, length: 7 },
      { type: 'italic', offset: 11, length: 2 },
    ]);
    expect(sent.parseMode).toBeUndefined();
  });

  it('words formatted after Schedule reach the post with their flag: Update post, and Update all (review, 13 Dec)', async () => {
    for (const how of ['post', 'draft'] as const) {
      const { person, socialAccountId, draft } = await draftOn('plain words', {});
      const scheduled = await person.agent
        .post(`/api/drafts/${draft.id}/schedule`)
        .send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [socialAccountId] })
        .expect(201);
      const postId = scheduled.body.posts[0].id as string;
      expect(await row(postId)).toMatchObject({ formatted: false });
      const edited = await person.agent.patch(`/api/drafts/${draft.id}`).send({ revision: scheduled.body.draft?.revision ?? draft.revision, text: '**bold** words', formatted: true }).expect(200);
      if (how === 'post') await person.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId }], revision: edited.body.revision }).expect(200);
      else await person.agent.post(`/api/drafts/${draft.id}/update`).send({ reviewed: [{ postId, socialAccountId }], revision: edited.body.revision }).expect(200);
      expect(await row(postId)).toMatchObject({ formatted: true, text: '**bold** words' });
    }
  });

  it('a post whose words are the same but newly formatted counts as changed, so Update offers it (review, 13 Dec)', async () => {
    const { person, socialAccountId, draft } = await draftOn('**same** words', {});
    const scheduled = await person.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [socialAccountId] })
      .expect(201);
    const postId = scheduled.body.posts[0].id as string;
    const before = await person.agent.get(`/api/posts/${postId}`).expect(200);
    expect(before.body.changed).toBe(false);
    await person.agent.patch(`/api/drafts/${draft.id}`).send({ revision: scheduled.body.draft?.revision ?? draft.revision, formatted: true }).expect(200);
    const after = await person.agent.get(`/api/posts/${postId}`).expect(200);
    expect(after.body.changed).toBe(true);
  });

  it('words never formatted post every star as typed, as before', async () => {
    const { person, socialAccountId, draft } = await draftOn('2*3*4 and **not bold**', {});
    expect(draft.formatted).toBe(false);
    await scheduleAndSend(person, draft, socialAccountId);
    const sent = stand.messages.find((message) => message.chatId === news.id)!;
    expect(sent.text).toBe('2*3*4 and **not bold**');
    expect(sent.entities).toBeUndefined();
  });

  it("a network's own words carry their own flag; removing the version takes it away", async () => {
    const { person, draft } = await draftOn('shared *words*', { versions: { telegram: 'own **words**', discord: 'other' }, formattedVersions: ['telegram'] });
    expect(draft.formatted).toBe(false);
    expect(draft.formattedVersions).toEqual(['telegram']);
    const removed = await person.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, versions: { telegram: null } }).expect(200);
    expect(removed.body.formattedVersions).toEqual([]);
  });

  it('counts formatted words for Telegram without their marks at Schedule', async () => {
    const words = `**${'a'.repeat(4096)}**`;
    const formatted = await draftOn(words, { formatted: true });
    await formatted.person.agent
      .post(`/api/drafts/${formatted.draft.id}/schedule`)
      .send({ revision: formatted.draft.revision, publishAt: new Date(Date.now() + 120_000).toISOString(), socialAccountIds: [formatted.socialAccountId] })
      .expect(201);
  });

  it('refuses a flag that is not true, or a list that is not of networks, in plain words', async () => {
    const person = await api.person();
    const created = await person.agent.post('/api/drafts').send({ text: '' }).expect(201);
    const bad = await person.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, formatted: 'yes' }).expect(400);
    expect(bad.body.message).toContain('Nothing was saved.');
    const worse = await person.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, formattedVersions: ['myspace'] }).expect(400);
    expect(worse.body.message).toContain('Nothing was saved.');
  });
});

describe('Telegram images, against the stand-in', () => {
  let tg: TelegramStandIn;
  let chat: TelegramStandInChat;
  let send: (content: Content) => Promise<Outcome | { prepared: Prepared }>;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };

  beforeAll(async () => {
    tg = await startTelegramStandIn();
    const bot = tg.addBot('images_bot');
    chat = tg.addChat({ type: 'channel', title: 'Images', username: 'images_channel' });
    tg.addAdmin(bot, chat);
    const connector = realConnectors({ telegram: { apiUrl: tg.url } }).telegram;
    const connection = await connector.connect!({ handle: '@images_channel', password: bot.token }, base);
    const ctx = { ...base, account: connection.account, secrets: connection.secrets };
    // Prepare, then the one send, as the engine does: a refusal in prepare sends nothing.
    send = async (content) => {
      const prepared = await connector.prepare(ctx, content);
      if ('kind' in prepared) return prepared;
      return connector.publish(ctx, prepared.prepared, 'key');
    };
  });
  afterAll(() => tg.close());

  const picture = async (width: number, height: number, contentType: 'image/jpeg' | 'image/gif' = 'image/jpeg'): Promise<ContentMedia> => {
    const made = sharp({ create: { width, height, channels: 3, background: '#3366aa' } });
    const bytes = new Uint8Array(contentType === 'image/gif' ? await animatedGif(width, height) : await made.jpeg().toBuffer());
    return { id: randomUUID(), contentType, width, height, description: 'A blue square', bytes };
  };
  const latest = (count: number) => tg.messages.filter((message) => message.chatId === chat.id).slice(-count);

  it('one photo goes as a photo, with the words as its caption', async () => {
    const before = tg.sends;
    const outcome = await send({ text: 'One photo', media: [await picture(200, 100)] });
    expect(outcome).toMatchObject({ kind: 'posted', url: expect.stringMatching(/^https:\/\/t\.me\/images_channel\/\d+$/) });
    expect(tg.sends - before).toBe(1);
    expect(latest(1)).toMatchObject([{ text: 'One photo', file: { kind: 'photo', contentType: 'image/jpeg' } }]);
  });

  it('three photos go as one album in one call, the words on the first only, named by the first message', async () => {
    const before = tg.sends;
    const outcome = await send({ text: 'An album', media: [await picture(100, 100), await picture(120, 100), await picture(140, 100)] });
    expect(tg.sends - before).toBe(1);
    const album = latest(3);
    expect(album.map((message) => [message.text, message.file?.kind])).toEqual([['An album', 'photo'], ['', 'photo'], ['', 'photo']]);
    expect(new Set(album.map((message) => message.mediaGroupId)).size).toBe(1);
    expect(outcome).toMatchObject({ kind: 'posted', externalId: `${chat.id}:${album[0]!.messageId}` });
  });

  it('an animated GIF goes alone as one animation upload', async () => {
    const before = tg.sends;
    const moving = await picture(60, 60, 'image/gif');
    expect(await send({ text: 'Moving', media: [moving] })).toMatchObject({ kind: 'posted' });
    expect(tg.sends - before).toBe(1);
    expect(latest(1)).toMatchObject([{ text: 'Moving', file: { kind: 'animation', contentType: 'image/gif', bytes: moving.bytes!.length } }]);
  });

  it('a post of images alone goes with no caption', async () => {
    expect(await send({ text: '', media: [await picture(80, 80), await picture(90, 80)] })).toMatchObject({ kind: 'posted' });
    expect(latest(2).map((message) => message.text)).toEqual(['', '']);
  });

  it('formatted words with one photo: the caption without its marks, bold and italic as caption entities, no parse_mode (14 Dec)', async () => {
    expect(await send({ text: '**Shipped** *v2*', formatted: true, media: [await picture(200, 100)] })).toMatchObject({ kind: 'posted' });
    const [sent] = latest(1);
    expect(sent).toMatchObject({ text: 'Shipped v2', file: { kind: 'photo' } });
    expect(sent!.entities).toEqual([
      { type: 'bold', offset: 0, length: 7 },
      { type: 'italic', offset: 8, length: 2 },
    ]);
    expect(sent!.parseMode).toBeUndefined();
  });

  it('formatted words with an album: the marks go with the caption on the first photo only (14 Dec)', async () => {
    expect(await send({ text: 'An **album**', formatted: true, media: [await picture(100, 100), await picture(120, 100)] })).toMatchObject({ kind: 'posted' });
    const album = latest(2);
    expect(album.map((message) => message.text)).toEqual(['An album', '']);
    expect(album[0]!.entities).toEqual([{ type: 'bold', offset: 3, length: 5 }]);
    expect(album[1]!.entities).toBeUndefined();
  });

  it('a formatted caption counts without its marks: 1,024 letters in bold fit beside a photo (14 Dec)', async () => {
    const words = `**${'a'.repeat(1024)}**`;
    expect(await send({ text: words, formatted: true, media: [await picture(80, 80)] })).toMatchObject({ kind: 'posted' });
    expect(latest(1)[0]!.text).toBe('a'.repeat(1024));
  });

  it('words over the caption length with images are refused before anything is sent; the same words alone still go', async () => {
    const before = tg.sends;
    const words = 'a'.repeat(1025);
    expect(await send({ text: words, media: [await picture(80, 80)] })).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect(tg.sends).toBe(before);
    expect(await send({ text: words })).toMatchObject({ kind: 'posted' });
  });

  it('a photo longer than 20 times its width is refused before anything is sent, saying which image', async () => {
    const before = tg.sends;
    const outcome = await send({ text: 'A strip', media: [await picture(100, 100), await picture(2100, 100)] });
    expect(outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused', detail: expect.stringContaining('image 2') });
    expect(tg.sends).toBe(before);
  });

  it('a GIF with other images is refused before anything is sent', async () => {
    const before = tg.sends;
    expect(await send({ text: 'Mixed', media: [await picture(60, 60, 'image/gif'), await picture(80, 80)] })).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(tg.sends).toBe(before);
  });

  it('an image Telegram refuses for its kind or shape fails the post saying so, never as words refused', async () => {
    const count = tg.messages.length;
    tg.next('photo_invalid');
    expect(await send({ text: 'Odd shape', media: [await picture(80, 80)] })).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(tg.messages.length).toBe(count);
  });

  it('an image Telegram refuses for its size fails the post as too large, with nothing stored', async () => {
    const count = tg.messages.length;
    tg.next('photo_too_big');
    expect(await send({ text: 'Too big', media: [await picture(80, 80)] })).toMatchObject({ kind: 'rejected', problem: 'image_too_large' });
    expect(tg.messages.length).toBe(count);
  });
});
