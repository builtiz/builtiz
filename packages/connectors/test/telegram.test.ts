import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectRefused, HttpFailure, type BaseContext, type CallContext, type Http, type HttpAnswer } from '../src/contract.js';
import { classifyTelegramSend, hideBotToken, overLimit, RULES, telegramConnector, telegramCount, telegramPostAddress } from '../src/index.js';
import { startTelegramStandIn, type TelegramStandIn, type TelegramStandInBot, type TelegramStandInChat } from '../src/testing/index.js';

/** A plain client over fetch: a connection that never opened is "not sent", anything else after it may have been. */
const http: Http = {
  async request(request) {
    let answer: Response;
    try {
      answer = await fetch(request.url, {
        method: request.method,
        headers: { ...(request.json !== undefined ? { 'content-type': 'application/json' } : {}), ...request.headers },
        ...(request.json !== undefined ? { body: JSON.stringify(request.json) } : {}),
        redirect: 'manual',
        signal: request.signal ?? AbortSignal.timeout(request.timeoutMs),
      });
    } catch (error) {
      // Undici's words name the address, token and all: the connector must take it out.
      throw new HttpFailure(!/ECONNREFUSED/.test(String((error as { cause?: unknown }).cause ?? error)), `${String(error)} at ${request.url}`);
    }
    const headers: Record<string, string> = {};
    answer.headers.forEach((value, name) => (headers[name] = value));
    return { status: answer.status, headers, body: Buffer.from(await answer.arrayBuffer()) };
  },
};
const base: BaseContext = { http, resolveTxt: async () => [], now: () => new Date() };
const answer = (status: number, value: unknown = {}): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(value)) });
const channel = { networkAccountId: '-1001234567890', handle: 'builtiz_news' };
const now = new Date('2026-12-08T10:00:00Z');
const file = { file_id: 'telegram-file', file_unique_id: 'unique-file', width: 90, height: 90 };
const receipt = (messageId: number, group?: string) => ({
  message_id: messageId,
  chat: { id: Number(channel.networkAccountId) },
  ...(group === undefined ? {} : { media_group_id: group }),
});
const picture = (id: number, group = 'album-id') => ({ ...receipt(id, group), photo: [file] });
const albumSend = { method: 'sendMediaGroup', messageCount: 2 } as const;

describe('how Telegram counts characters', () => {
  it('counts UTF-16 units, so an emoji is 2 and the count is never below what a person sees', () => {
    expect(telegramCount('hello')).toBe(5);
    expect(telegramCount('🚀')).toBe(2);
    expect(telegramCount('café 日本語')).toBe(8);
    expect(overLimit('telegram', 'a'.repeat(4096))).toBe(0);
    expect(overLimit('telegram', 'a'.repeat(4097))).toBe(1);
    expect(overLimit('telegram', '🚀'.repeat(2049))).toBe(2);
  });

  it('says a lost reply cannot be checked, and Telegram makes the link preview', () => {
    expect(RULES.telegram.check).toBe('none');
    expect(RULES.telegram.linkPreview).toBe('network');
  });
});

describe('what each answer to a sendMessage means', () => {
  it('a sent message is posted, with its address', () => {
    const outcome = classifyTelegramSend(answer(200, { ok: true, result: receipt(7) }), channel, now);
    expect(outcome).toEqual({ kind: 'posted', externalId: '-1001234567890:7', url: 'https://t.me/builtiz_news/7' });
  });

  it.each([
    ['zero message ID', receipt(0)],
    ['negative message ID', receipt(-7)],
    ['missing chat', { message_id: 7 }],
    ['different chat', { ...receipt(7), chat: { id: -1001234567891 } }],
    ['array for a single send', [receipt(7), receipt(8)]],
  ])('keeps a single send uncertain with %s', (_label, result) => {
    expect(classifyTelegramSend(answer(200, { ok: true, result }), channel, now).kind).toBe('unknown');
  });

  it.each([
    ['single object for an album', picture(7)],
    ['too few messages', [picture(7)]],
    ['too many messages', [picture(7), picture(8), picture(9)]],
    ['a zero message ID', [picture(7), picture(0)]],
    ['a repeated message ID', [picture(7), picture(7)]],
    ['a different chat', [picture(7), { ...picture(8), chat: { id: -1001234567891 } }]],
    ['different group IDs', [picture(7, 'first'), picture(8, 'second')]],
    ['a missing group ID on one message', [picture(7), { ...picture(8), media_group_id: undefined }]],
    ['missing group IDs on all messages', [picture(7), picture(8)].map((msg) => ({ ...msg, media_group_id: undefined }))],
    ['blank group IDs', [picture(7, ' '), picture(8, ' ')]],
    ['a text-only message', [picture(7), { ...receipt(8, 'album-id'), text: 'Only text' }]],
    ['a video message', [picture(7), { ...receipt(8, 'album-id'), video: file }]],
    ['an empty list of photo sizes', [picture(7), { ...picture(8), photo: [] }]],
    ['a malformed photo size', [picture(7), { ...picture(8), photo: [{}] }]],
  ])('keeps a two-image send uncertain with %s', (_label, result) => {
    expect(classifyTelegramSend(answer(200, { ok: true, result }), channel, now, albumSend).kind).toBe('unknown');
  });

  it('keeps the first message link for a complete photo album', () => {
    const reply = answer(200, { ok: true, result: [picture(7), picture(8)] });
    const expected = { kind: 'posted', externalId: '-1001234567890:7', url: 'https://t.me/builtiz_news/7' };
    expect(classifyTelegramSend(reply, channel, now, albumSend)).toEqual(expected);
    expect(classifyTelegramSend(reply, channel, now).kind).toBe('unknown');
  });

  it.each([
    ['sendPhoto', { photo: [file] }],
    ['sendAnimation', { animation: { ...file, duration: 1 }, document: file }],
  ] as const)('requires matching media for %s', (method, media) => {
    const send = { method, messageCount: 1 } as const;
    const outcome = (fields: object) => classifyTelegramSend(answer(200, { ok: true, result: { ...receipt(7), ...fields } }), channel, now, send).kind;
    expect(outcome({ text: 'Only text' })).toBe('unknown');
    expect(outcome({ video: file })).toBe('unknown');
    expect(outcome(media)).toBe('posted');
  });

  it('gives a private channel the members-only address, and a small group none', () => {
    expect(telegramPostAddress({ networkAccountId: '-1001234567890', handle: '' }, 3)).toBe('https://t.me/c/1234567890/3');
    expect(telegramPostAddress({ networkAccountId: '-4012345', handle: '' }, 3)).toBe('');
    // A small group's id can start with -100 too: only -100 and 10 digits or more is a channel's or supergroup's.
    expect(telegramPostAddress({ networkAccountId: '-1001234567', handle: '' }, 3)).toBe('');
    expect(telegramPostAddress({ networkAccountId: '-1000000001', handle: '' }, 3)).toBe('');
  });

  it('a 200 that is not a sent message, a 5xx, 408, 409 or a body that is not Telegram\'s is unknown, never sent again unchecked', () => {
    for (const reply of [answer(200, { ok: true }), answer(200, 'html'), answer(500, { ok: false }), answer(502), answer(408), answer(409), answer(400, 'not json')]) {
      expect(classifyTelegramSend(reply, channel, now).kind).toBe('unknown');
    }
  });

  it('a 429 waits for retry_after, at least a minute', () => {
    const long = classifyTelegramSend(answer(429, { ok: false, error_code: 429, description: 'Too Many Requests: retry after 300', parameters: { retry_after: 300 } }), channel, now);
    expect(long).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 300_000) });
    const short = classifyTelegramSend(answer(429, { ok: false, parameters: { retry_after: 3 } }), channel, now);
    expect(short).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 60_000) });
  });

  it('a 401 checks the token once; a 404, a 403, a lost chat or lost rights ask for a reconnect', () => {
    expect(classifyTelegramSend(answer(401, { ok: false, description: 'Unauthorized' }), channel, now)).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
    for (const reply of [
      answer(404, { ok: false, description: 'Not Found' }),
      answer(403, { ok: false, description: 'Forbidden: bot is not a member of the channel chat' }),
      answer(400, { ok: false, description: 'Bad Request: chat not found' }),
      answer(400, { ok: false, description: 'Bad Request: need administrator rights in the channel chat' }),
      answer(400, { ok: false, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -1009 } }),
      // The chat is gone or the bot lost its rights: Telegram's words today, in any case.
      answer(400, { ok: false, description: 'Bad Request: group chat was deactivated' }),
      answer(400, { ok: false, description: 'Bad Request: CHAT_RESTRICTED' }),
      answer(400, { ok: false, description: 'Bad Request: CHAT_ADMIN_REQUIRED' }),
      answer(400, { ok: false, description: 'Bad Request: TOPIC_CLOSED' }),
      answer(400, { ok: false, description: 'Bad Request: CHAT_WRITE_FORBIDDEN' }),
    ]) {
      expect(classifyTelegramSend(reply, channel, now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    }
  });

  it('a group that became a supergroup names its new id, for the engine to follow; a strange id is not followed', () => {
    const moved = (value: unknown) => classifyTelegramSend(answer(400, { ok: false, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: value } }), { networkAccountId: '-4012345', handle: '' }, now);
    expect(moved(-1001234567890)).toEqual({ kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: expect.any(String), movedTo: '-1001234567890' });
    for (const odd of ['-1001234567890', 12, -4012345, 1.5, null]) {
      const outcome = moved(odd);
      expect(outcome).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
      expect(outcome).not.toHaveProperty('movedTo');
    }
  });

  it('too long and any other 400 are refused, nothing written', () => {
    expect(classifyTelegramSend(answer(400, { ok: false, description: 'Bad Request: message is too long' }), channel, now)).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect(classifyTelegramSend(answer(400, { ok: false, description: 'Bad Request: message text is empty' }), channel, now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });
});

describe('a bot token never leaves the connector', () => {
  it('takes a token out of any text', () => {
    // Made-up, and built here so no line of the repo has the shape of a real bot token (the secrets check reads them).
    const token = ['123456789', 'AAHfakeTestTokenNotRealX'.padEnd(34, 'y')].join(':');
    expect(hideBotToken(`POST http://x/bot${token}/sendMessage failed`)).not.toContain('AAHfake');
    expect(hideBotToken(token)).toBe('[token]');
  });
});

describe('Telegram against a stand-in', () => {
  let stand: TelegramStandIn;
  let bot: TelegramStandInBot;
  let news: TelegramStandInChat;
  let connector: ReturnType<typeof telegramConnector>;

  beforeEach(async () => {
    stand = await startTelegramStandIn();
    bot = stand.addBot('builtiz_news_bot');
    news = stand.addChat({ type: 'channel', title: 'Builtiz news', username: 'builtiz_news' });
    stand.addAdmin(bot, news);
    connector = telegramConnector({ apiUrl: stand.url });
  });
  afterEach(() => stand.close());

  const refused = async (handle: string, password: string) => {
    const error = await connector.connect!({ handle, password }, base).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectRefused);
    return (error as ConnectRefused).problem;
  };

  it('connects a public channel by @name, a t.me address or its id, and keeps the token as the sign-in', async () => {
    for (const handle of ['@builtiz_news', 'builtiz_news', 'https://t.me/builtiz_news', String(news.id)]) {
      const connection = await connector.connect!({ handle, password: ` ${bot.token} ` }, base);
      // In a channel the channel is the sender, so no sender name is kept.
      expect(connection.account).toEqual({ networkAccountId: String(news.id), handle: 'builtiz_news', name: 'Builtiz news', serverUrl: stand.url, senderName: null });
      expect(connection.secrets).toEqual({ botToken: bot.token });
      expect(connection.signInEndsAt).toBeNull();
    }
  });

  it('connects a private channel by its id, named by its title', async () => {
    const team = stand.addChat({ type: 'channel', title: 'Team notes', username: null });
    stand.addAdmin(bot, team);
    const connection = await connector.connect!({ handle: String(team.id), password: bot.token }, base);
    expect(connection.account).toMatchObject({ handle: '', name: 'Team notes' });
  });

  it('refuses a token Telegram does not know or not shaped like one, a chat the bot is not in, and a bot that may not post', async () => {
    expect(await refused('@builtiz_news', 'my password')).toBe('bot_token_refused');
    expect(await refused('@builtiz_news', `${bot.id}:${'x'.repeat(35)}`)).toBe('bot_token_refused');
    expect(await refused('@someone_else', bot.token)).toBe('chat_not_found');
    expect(await refused('not a channel!', bot.token)).toBe('chat_shape');
    const quiet = stand.addChat({ type: 'channel', title: 'Quiet', username: 'quiet_channel' });
    stand.addAdmin(bot, quiet, { canPost: false });
    expect(await refused('@quiet_channel', bot.token)).toBe('bot_cannot_post');
    // A public channel the bot is not in: Telegram answers it by its @name, and the bot has "left" it.
    stand.addChat({ type: 'channel', title: 'Elsewhere', username: 'elsewhere_channel' });
    expect(await refused('@elsewhere_channel', bot.token)).toBe('bot_cannot_post');
    // An invite link names no chat a bot can find.
    expect(await refused('https://t.me/+AbCdEf123', bot.token)).toBe('chat_shape');
  });

  it('a connect that cannot reach Telegram says so, without the token', async () => {
    const down = telegramConnector({ apiUrl: 'http://127.0.0.1:65530' });
    const error = (await down.connect!({ handle: '@builtiz_news', password: bot.token }, base).catch((e: unknown) => e)) as ConnectRefused;
    expect(error.problem).toBe('network_unreachable');
    expect(error.message).not.toContain(bot.token.split(':')[1]);
  });

  const ctx = async (): Promise<CallContext> => {
    const connection = await connector.connect!({ handle: '@builtiz_news', password: bot.token }, base);
    return { ...base, account: connection.account, secrets: connection.secrets };
  };

  it('posts plain text once, and the post can be deleted by its id', async () => {
    const call = await ctx();
    const prepared = await connector.prepare(call, { text: 'Shipped *v2* <today> & more https://builtiz.com' });
    if (!('prepared' in prepared)) throw new Error('not prepared');
    const outcome = await connector.publish(call, prepared.prepared, connector.newPostKey());
    expect(outcome).toMatchObject({ kind: 'posted', url: `https://t.me/builtiz_news/1` });
    expect(stand.messages[0]!.text).toBe('Shipped *v2* <today> & more https://builtiz.com');
    if (outcome.kind !== 'posted') throw new Error('not posted');
    await connector.deletePost!(call, outcome.externalId);
    expect(stand.messagesIn(news.id)).toBe(0);
  });

  it('matches an album receipt against the number of prepared photos', async () => {
    const call = await ctx();
    const photo = { id: 'sample', description: '', bytes: Buffer.from('sample'), contentType: 'image/png', width: 100, height: 100 };
    const result = await connector.prepare(call, { text: 'Three photos', media: [photo, photo, photo] });
    if (!('prepared' in result)) throw new Error('not prepared');
    const messages = [1, 2].map((message_id) => ({ message_id, chat: { id: news.id }, media_group_id: 'sample-album', photo: [file] }));
    const request = async () => answer(200, { ok: true, result: messages });
    expect(await connector.publish({ ...call, http: { request } }, result.prepared, 'key')).toMatchObject({ kind: 'unknown' });
    messages.push({ message_id: 3, chat: { id: news.id }, media_group_id: 'sample-album', photo: [] });
    expect(await connector.publish({ ...call, http: { request } }, result.prepared, 'key')).toMatchObject({ kind: 'unknown' });
    messages[2]!.photo = [file];
    expect(await connector.publish({ ...call, http: { request } }, result.prepared, 'key')).toEqual({
      kind: 'posted', externalId: `${news.id}:1`, url: 'https://t.me/builtiz_news/1',
    });
  });

  it('formatted words go without their marks, with bold and italic as entities and no parse_mode', async () => {
    const call = await ctx();
    const prepared = await connector.prepare(call, { text: '🚀 **Shipped** *v2* <today> & 2\\*3', formatted: true });
    if (!('prepared' in prepared)) throw new Error('not prepared');
    await connector.publish(call, prepared.prepared, connector.newPostKey());
    const sent = stand.messages[0]!;
    expect(sent.text).toBe('🚀 Shipped v2 <today> & 2*3');
    expect(sent.entities).toEqual([
      { type: 'bold', offset: 3, length: 7 },
      { type: 'italic', offset: 11, length: 2 },
    ]);
    expect(sent.parseMode).toBeUndefined();
  });

  it('words never formatted keep every star and send no entities, as before', async () => {
    const call = await ctx();
    const prepared = await connector.prepare(call, { text: '**not** formatted 2*3*4' });
    if (!('prepared' in prepared)) throw new Error('not prepared');
    await connector.publish(call, prepared.prepared, connector.newPostKey());
    expect(stand.messages[0]!.text).toBe('**not** formatted 2*3*4');
    expect(stand.messages[0]!.entities).toBeUndefined();
  });

  it('counts formatted words without their marks: 4,096 letters in bold fit', async () => {
    const call = await ctx();
    const words = `**${'a'.repeat(4096)}**`;
    expect(await connector.prepare(call, { text: words, formatted: true })).toHaveProperty('prepared');
    expect(await connector.prepare(call, { text: words })).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    // Marks around nothing but spaces leave no words.
    expect(await connector.prepare(call, { text: '** **', formatted: true })).toHaveProperty('prepared');
  });

  it('a cut connection after the send is unknown and cannot be checked; one that never opened is not sent', async () => {
    const call = await ctx();
    stand.next('lost_reply');
    const outcome = await connector.publish(call, { text: 'one' }, 'k');
    expect(outcome.kind).toBe('unknown');
    expect(JSON.stringify(outcome)).not.toContain(bot.token.split(':')[1]);
    expect(await connector.findPost(call, { postKey: 'k', text: 'one', sentAfter: new Date() })).toBe('cannot_check');
    const down = telegramConnector({ apiUrl: 'http://127.0.0.1:65530' });
    expect((await down.publish(call, { text: 'two' }, 'k')).kind).toBe('not_sent');
  });

  it('refuses a post over 4,096 or with no words before calling Telegram', async () => {
    const call = await ctx();
    expect(await connector.prepare(call, { text: 'a'.repeat(4097) })).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect(await connector.prepare(call, { text: '  \n ' })).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(stand.sends).toBe(0);
  });

  it('a token replaced in BotFather ends the sign-in at the check; a working one is kept', async () => {
    const call = await ctx();
    expect(await connector.refresh(call.account, call.secrets, base)).toEqual({ botToken: bot.token });
    stand.replaceToken(bot);
    await expect(connector.refresh(call.account, call.secrets, base)).rejects.toMatchObject({ name: 'SignInEnded', problem: 'needs_reconnecting' });
  });

  it('lists the chats the bot was added to, newest first, leaving out one it was removed from', async () => {
    const team = stand.addChat({ type: 'supergroup', title: 'Team', username: null });
    const old = stand.addChat({ type: 'channel', title: 'Old', username: 'old_channel' });
    stand.addAdmin(bot, team);
    stand.addAdmin(bot, old);
    stand.remove(bot, old);
    expect(await connector.findChats!(bot.token, base)).toEqual([
      { id: String(team.id), title: 'Team', username: null, kind: 'group' },
      { id: String(news.id), title: 'Builtiz news', username: 'builtiz_news', kind: 'channel' },
    ]);
  });

  it('lists a channel from a post in it, so a bot added more than a day ago is found, and connect still checks its rights', async () => {
    const hidden = stand.addChat({ type: 'channel', title: 'Hidden', username: null });
    stand.addAdmin(bot, hidden);
    // A day passes: Telegram no longer holds the updates that said the bot was added.
    stand.forgetUpdates(bot);
    expect(await connector.findChats!(bot.token, base)).toEqual([]);
    stand.addChannelPost(bot, hidden, 'hello');
    stand.addChannelPost(bot, hidden, 'again');
    expect(await connector.findChats!(bot.token, base)).toEqual([{ id: String(hidden.id), title: 'Hidden', username: null, kind: 'channel' }]);
    expect((await connector.connect!({ handle: String(hidden.id), password: bot.token }, base)).account).toMatchObject({ networkAccountId: String(hidden.id), name: 'Hidden', handle: '' });
    // Listed from a post, but "Post messages" was turned off since: connect refuses, as it always has.
    const quiet = stand.addChat({ type: 'channel', title: 'Quiet', username: null });
    stand.addAdmin(bot, quiet, { canPost: false });
    stand.forgetUpdates(bot);
    stand.addChannelPost(bot, quiet, 'hi');
    expect((await connector.findChats!(bot.token, base)).map((chat) => chat.title)).toEqual(['Quiet']);
    expect(await refused(String(quiet.id), bot.token)).toBe('bot_cannot_post');
  });

  it('a change to the bot in a channel decides it over a post there: a bot removed stays unlisted', async () => {
    const gone = stand.addChat({ type: 'channel', title: 'Gone', username: 'gone_channel' });
    stand.addAdmin(bot, gone);
    stand.addChannelPost(bot, gone, 'before');
    stand.remove(bot, gone);
    expect((await connector.findChats!(bot.token, base)).map((chat) => chat.title)).toEqual(['Builtiz news']);
    // Telegram sends no posts to a removed bot, but a post read after the change still does not bring it back.
    const scripted: Http = {
      request: async () =>
        answer(200, {
          ok: true,
          result: [
            { update_id: 1, my_chat_member: { chat: { id: -1007, type: 'channel', title: 'Left' }, new_chat_member: { status: 'left' } } },
            { update_id: 2, channel_post: { chat: { id: -1007, type: 'channel', title: 'Left' }, text: 'x' } },
            { update_id: 3, edited_channel_post: { chat: { id: -1008, type: 'channel', title: 'Edited', username: 'edited_x' }, text: 'y' } },
            { update_id: 4, message: { chat: { id: -1009, type: 'supergroup', title: 'Group' }, text: 'z' } },
          ],
        }),
    };
    expect(await connector.findChats!(bot.token, { ...base, http: scripted })).toEqual([{ id: '-1008', title: 'Edited', username: 'edited_x', kind: 'channel' }]);
  });

  it('cannot list the chats of a bot whose updates go to a webhook, or a token Telegram does not know', async () => {
    stand.setWebhook(bot);
    await expect(connector.findChats!(bot.token, base)).rejects.toMatchObject({ problem: 'bot_in_use' });
    await expect(connector.findChats!(`${bot.id}:${'y'.repeat(35)}`, base)).rejects.toMatchObject({ problem: 'bot_token_refused' });
  });

  it('connects a group where the bot is a plain member, and refuses one where only admins may send', async () => {
    const open = stand.addChat({ type: 'supergroup', title: 'Open group', username: 'open_group_x' });
    stand.addMember(bot, open);
    expect((await connector.connect!({ handle: '@open_group_x', password: bot.token }, base)).account.name).toBe('Open group');
    const closed = stand.addChat({ type: 'supergroup', title: 'Closed group', username: 'closed_group_x', membersMaySend: false });
    stand.addMember(bot, closed);
    expect(await refused('@closed_group_x', bot.token)).toBe('bot_cannot_post');
  });

  it('says a limit or a refused token as such when it comes at the chat or the rights check', async () => {
    const scripted = (fail: 'getChat' | 'getChatMember', status: number): Http => ({
      async request(request) {
        const method = request.url.split('/').pop()!;
        if (method === fail) return answer(status, { ok: false, error_code: status, description: 'scripted', parameters: { retry_after: 5 } });
        if (method === 'getMe') return answer(200, { ok: true, result: { id: 1, is_bot: true } });
        if (method === 'getChat') return answer(200, { ok: true, result: { id: -1001, type: 'channel', title: 'C' } });
        return answer(200, { ok: true, result: { status: 'administrator', can_post_messages: true } });
      },
    });
    const problem = async (http: Http) => ((await connector.connect!({ handle: '@some_channel', password: bot.token }, { ...base, http }).catch((e: unknown) => e)) as ConnectRefused).problem;
    expect(await problem(scripted('getChat', 401))).toBe('bot_token_refused');
    expect(await problem(scripted('getChatMember', 429))).toBe('limited');
    expect(await problem(scripted('getChatMember', 401))).toBe('bot_token_refused');
    // The wait Telegram asked for travels with the refusal, for the "try again" sentence.
    const wait = (await connector.connect!({ handle: '@some_channel', password: bot.token }, { ...base, http: scripted('getChatMember', 429) }).catch((e: unknown) => e)) as ConnectRefused;
    expect(wait.retryAfterSeconds).toBe(5);
  });

  it('lists the chats of a bot whose updates are large, and a restricted bot that may send', async () => {
    const big = { ok: true, result: Array.from({ length: 100 }, (_, i) => ({ update_id: i, message: { text: 'x'.repeat(4000) } })) };
    big.result.push({ update_id: 101, my_chat_member: { chat: { id: -1009, type: 'supergroup', title: 'Busy' }, new_chat_member: { status: 'restricted', can_send_messages: true } } } as never);
    const http: Http = { request: async () => answer(200, big) };
    expect(await connector.findChats!(bot.token, { ...base, http })).toEqual([{ id: '-1009', title: 'Busy', username: null, kind: 'group' }]);
  });

  it('a bot taken out of the channel asks for a reconnect, with nothing posted', async () => {
    const call = await ctx();
    stand.remove(bot, news);
    expect(await connector.publish(call, { text: 'hi' }, 'k')).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(stand.messagesIn(news.id)).toBe(0);
  });

  it('in a group, keeps the bot as the sender', async () => {
    const team = stand.addChat({ type: 'supergroup', title: 'Team', username: 'team_group_x' });
    stand.addMember(bot, team);
    expect((await connector.connect!({ handle: '@team_group_x', password: bot.token }, base)).account.senderName).toBe('builtiz_news_bot');
  });

  it('follows a group that became a supergroup, at connect and when a send finds it', async () => {
    const small = stand.addChat({ type: 'group', title: 'Small team', username: null });
    stand.addAdmin(bot, small);
    const before = await connector.connect!({ handle: String(small.id), password: bot.token }, base);
    expect(before.account.networkAccountId).toBe(String(small.id));
    expect(before).not.toHaveProperty('movedFrom');
    const big = stand.upgrade(small);
    // A send to the old id answers the new one, and nothing is posted.
    const call = { ...base, account: before.account, secrets: before.secrets };
    expect(await connector.publish(call, { text: 'hi' }, 'k')).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting', movedTo: String(big.id) });
    expect(stand.messages).toHaveLength(0);
    expect(await connector.canPostIn!(call, String(big.id))).toBe(true);
    // Connecting by the old id lands on the new one, and says where it came from.
    const after = await connector.connect!({ handle: String(small.id), password: bot.token }, base);
    expect(after.account).toMatchObject({ networkAccountId: String(big.id), name: 'Small team', senderName: 'builtiz_news_bot' });
    expect(after.movedFrom).toBe(String(small.id));
  });

  it('does not follow a supergroup the bot was left out of, or one it cannot see', async () => {
    const small = stand.addChat({ type: 'group', title: 'Small team', username: null });
    stand.addAdmin(bot, small);
    const before = await connector.connect!({ handle: String(small.id), password: bot.token }, base);
    const big = stand.upgrade(small, { keepBot: false });
    const call = { ...base, account: before.account, secrets: before.secrets };
    expect(await connector.canPostIn!(call, String(big.id))).toBe(false);
    expect(await connector.canPostIn!(call, '-1009999999999')).toBe(false);
    // Telegram could not be asked: thrown, so the post is tried again later.
    const down = telegramConnector({ apiUrl: 'http://127.0.0.1:65530' });
    await expect(down.canPostIn!(call, String(big.id))).rejects.toThrow(/could not be checked/);
  });

  it("reads the oldest 100 updates (Telegram's docs: the earliest unconfirmed first), so a chat joined after them is not listed", async () => {
    const busy = stand.addChat({ type: 'supergroup', title: 'Busy', username: null });
    stand.addMember(bot, busy);
    for (let i = 0; i < 120; i += 1) stand.addMessageUpdate(bot, busy, `message ${i}`);
    const late = stand.addChat({ type: 'channel', title: 'Late', username: 'late_channel' });
    stand.addAdmin(bot, late);
    const listed = (await connector.findChats!(bot.token, base)).map((chat) => chat.title);
    expect(listed).toContain('Busy');
    expect(listed).not.toContain('Late');
  });
});
