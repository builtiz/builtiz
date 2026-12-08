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
    const outcome = classifyTelegramSend(answer(200, { ok: true, result: { message_id: 7 } }), channel, now);
    expect(outcome).toEqual({ kind: 'posted', externalId: '-1001234567890:7', url: 'https://t.me/builtiz_news/7' });
  });

  it('gives a private channel the members-only address, and a small group none', () => {
    expect(telegramPostAddress({ networkAccountId: '-1001234567890', handle: '' }, 3)).toBe('https://t.me/c/1234567890/3');
    expect(telegramPostAddress({ networkAccountId: '-4012345', handle: '' }, 3)).toBe('');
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
    ]) {
      expect(classifyTelegramSend(reply, channel, now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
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
      expect(connection.account).toEqual({ networkAccountId: String(news.id), handle: 'builtiz_news', name: 'Builtiz news', serverUrl: stand.url });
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
});
