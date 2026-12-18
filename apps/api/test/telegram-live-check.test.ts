import type { Http, HttpAnswer } from '@builtiz/connectors';
import { startTelegramStandIn } from '@builtiz/connectors/testing';
import { accounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { saveConnection } from '../src/networks/social-accounts.js';
import { freshDb, testDatabaseUrl, TEST_TOKEN_KEYS } from './helpers.js';

describe('Telegram live check receipt handling', () => {
  let handle: DbHandle;
  let queue: Queue;
  let chatId: number;
  let accountId: string;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    const stand = await startTelegramStandIn();
    try {
      const bot = stand.addBot('test_bot');
      const chat = stand.addChat({ type: 'channel', title: 'Test', username: 'test_channel' });
      chatId = chat.id;
      stand.addAdmin(bot, chat);
      const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url });
      const connection = await networks.connectors.telegram.connect!({ handle: '@test_channel', password: bot.token }, networks.base);
      const [person] = await handle.db.insert(accounts).values({}).returning();
      const saved = await saveConnection(handle.db, queue, networks, person!.id, 'telegram', connection);
      if (saved.kind !== 'connected') throw new Error(saved.kind);
      accountId = saved.row.id;
    } finally {
      await stand.close();
    }
  });
  afterAll(async () => {
    await queue?.stop();
    await handle?.pool.end();
  });

  const argv = process.argv;
  const exitCode = process.exitCode;
  const signals = process.listeners('SIGINT');
  afterEach(() => {
    process.argv = argv;
    process.exitCode = exitCode;
    for (const listener of process.listeners('SIGINT')) if (!signals.includes(listener)) process.off('SIGINT', listener);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.doUnmock('../src/networks/guarded-http.js');
    vi.doUnmock('node:timers/promises');
  });

  const reply = (status: number, body: unknown): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(body)) });
  const ok = (result: unknown) => reply(200, { ok: true, result });
  const message = (id: number, chat = chatId) => ({ message_id: id, chat: { id: chat } });
  const album = () => [21, 24, 30].map((id) => ({ ...message(id), media_group_id: 'test-group', photo: [{ file_id: 'photo-id', file_unique_id: 'unique-photo', width: 90, height: 90 }] }));
  type Scenario = { me?: HttpAnswer; chat?: HttpAnswer; member?: HttpAnswer; updates?: HttpAnswer; lostReadback?: boolean; text?: HttpAnswer; images?: HttpAnswer; long?: HttpAnswer; lostLong?: boolean; failDelete?: number };

  async function run(scenario: Scenario, args = ['--post', '--images', '--length']) {
    const calls: string[] = [];
    const http: Http = {
      async request(request) {
        const method = request.url.split('/').pop();
        const json = request.json as { text?: string; message_id?: number; chat_id?: string };
        switch (method) {
          case 'getMe': return scenario.me ?? ok({ id: 1, is_bot: true });
          case 'getChat': return scenario.chat ?? ok({ id: chatId, type: 'channel' });
          case 'getChatMember':
            expect(json.chat_id).toBe(String(chatId));
            return scenario.member ?? ok({ status: 'administrator', user: { id: 1, is_bot: true }, can_post_messages: true });
          case 'getWebhookInfo': return ok({});
          case 'getUpdates':
            if (scenario.lostReadback) throw new Error('updates unavailable');
            return scenario.updates ?? ok([]);
          case 'sendMediaGroup':
            calls.push('album');
            return scenario.images ?? ok(album());
          case 'sendMessage':
            if (!json.text || json.text.includes('this chat does not exist')) {
              calls.push('diagnostic send');
              return reply(400, { ok: false, description: 'Bad Request: chat not found' });
            }
            if (!json.text.startsWith('🚀')) {
              calls.push('text');
              return scenario.text ?? ok(message(10));
            }
            if (json.text.endsWith('a')) {
              calls.push('too long');
              return reply(400, { ok: false, description: 'Bad Request: message is too long' });
            }
            calls.push('long');
            if (scenario.lostLong) throw new Error('response lost');
            return scenario.long ?? ok(message(40));
          case 'deleteMessage':
            expect(json.chat_id).toBe(String(chatId));
            calls.push(`delete ${json.message_id}`);
            return json.message_id === scenario.failDelete ? reply(200, { ok: false }) : ok(true);
          default: throw new Error('unexpected Telegram request');
        }
      },
    };
    vi.doMock('../src/networks/guarded-http.js', () => ({ guardedHttp: () => http, resolveTxt: async () => [] }));
    vi.doMock('node:timers/promises', async (original) => ({
      ...await original<typeof import('node:timers/promises')>(),
      setTimeout: async () => undefined,
    }));
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubEnv('DATABASE_URL', testDatabaseUrl());
    vi.stubEnv('TOKEN_KEYS', TEST_TOKEN_KEYS);
    vi.stubEnv('TELEGRAM_DEV_URL', 'http://127.0.0.1:12345');
    vi.stubEnv('SOCIAL_ACCOUNT_ID', accountId);
    process.argv = ['node', 'telegram-live-check', ...args];
    vi.resetModules();
    class Exit extends Error {
      constructor(readonly code: number) { super(`exit ${code}`); }
    }
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Exit(Number(code ?? 0)); });
    let code: number;
    try {
      await import('../src/telegram-live-check.js');
      code = Number(process.exitCode ?? 0);
    } catch (error) {
      if (!(error instanceof Exit)) throw error;
      code = error.code;
    }
    return { calls, code, exited: exit.mock.calls.length > 0, lines: consoleLog.mock.calls.flat().join('\n') };
  }

  it('only reads when --post is absent, even with the other posting flags', async () => {
    expect(await run({}, ['--images', '--length'])).toMatchObject({ calls: [], code: 0, exited: false });
  });

  it.each([
    ['unsuccessful bot lookup', () => ({ me: reply(200, { ok: false }) })],
    ['missing bot identity', () => ({ me: ok({ id: 1, is_bot: false }) })],
    ['different chat', () => ({ chat: ok({ id: chatId - 1, type: 'channel' }) })],
    ['different bot membership', () => ({ member: ok({ status: 'administrator', user: { id: 2, is_bot: true }, can_post_messages: true }) })],
    ['missing posting rights', () => ({ member: ok({ status: 'administrator', user: { id: 1, is_bot: true }, can_post_messages: false }) })],
    ['read-only group member', () => ({
      chat: ok({ id: chatId, type: 'group', permissions: { can_send_messages: false } }),
      member: ok({ status: 'member', user: { id: 1, is_bot: true } }),
    })],
    ['group member without photo rights when album was requested', () => ({
      chat: ok({ id: chatId, type: 'group', permissions: { can_send_messages: true, can_send_photos: false } }),
      member: ok({ status: 'member', user: { id: 1, is_bot: true } }),
    })],
    ['removed group member', () => ({
      chat: ok({ id: chatId, type: 'group' }),
      member: ok({ status: 'left', user: { id: 1, is_bot: true } }),
    })],
  ] as const)('stops all writes for %s', async (_label, scenario) => {
    expect(await run(scenario())).toMatchObject({ calls: [], code: 1 });
  });

  it('does not print contents returned by a diagnostic readback', async () => {
    const updates = ok([{ channel_post: { ...message(10), text: 'Private text from getUpdates' } }]);
    const result = await run({ updates }, ['--post']);
    expect(result.lines).toContain('Telegram kept the words');
    expect(result.lines).not.toContain('Private text from getUpdates');
    expect(result.calls).toEqual(['text', 'delete 10']);
  });

  it('deletes the confirmed test message when its diagnostic readback is unavailable', async () => {
    const result = await run({ lostReadback: true });
    expect(result.lines).toContain('readback unavailable');
    expect(result.calls).toContain('delete 10');
    expect(result.code).toBe(0);
  });

  it('stops after an uncertain text receipt without deleting a message', async () => {
    const result = await run({ text: ok(message(0)) });
    expect(result).toMatchObject({ calls: ['text'], code: 1 });
  });

  it('leaves all IDs alone when any album message is for another chat', async () => {
    const result = await run({ images: ok([album()[0], album()[1], message(30, chatId - 1)]) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album'], code: 1 });
  });

  it('stops before album cleanup when the response contains a text-only message in the same group', async () => {
    const images = album().map((item) => item.message_id === 30 ? { ...item, photo: undefined, text: 'Only text' } : item);
    const result = await run({ images: ok(images) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album'], code: 1 });
  });

  it('stops on a short album receipt even when every ID would otherwise be valid', async () => {
    const result = await run({ images: ok(album().slice(0, 2)) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album'], code: 1 });
  });

  it('checks all album deletions when Telegram returns HTTP 200 with ok false', async () => {
    const result = await run({ failDelete: 24 });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album', 'delete 21', 'delete 24', 'delete 30'], code: 1 });
    expect(result.lines).toMatch(/FAIL  delete picture message 24/);
  });

  it.each(['different chat', 'lost reply'])('stops further sends after a long send with %s', async (kind) => {
    const result = await run(kind === 'lost reply' ? { lostLong: true } : { long: ok(message(40, chatId - 1)) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album', 'delete 21', 'delete 24', 'delete 30', 'long'], code: 1 });
  });

  it.each([401, 429])('stops after HTTP %s during a length check', async (status) => {
    const result = await run({ long: reply(status, { ok: false }) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album', 'delete 21', 'delete 24', 'delete 30', 'long'], code: 1 });
  });

  it('continues to the next length after Telegram confirms a too-long refusal', async () => {
    const result = await run({ long: reply(400, { ok: false, description: 'Bad Request: message is too long' }) });
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album', 'delete 21', 'delete 24', 'delete 30', 'long', 'too long'], code: 0 });
  });

  it('deletes every confirmed message and continues after a definitive length refusal', async () => {
    const result = await run({});
    expect(result).toMatchObject({ calls: ['text', 'delete 10', 'album', 'delete 21', 'delete 24', 'delete 30', 'long', 'delete 40', 'too long'], code: 0 });
  });
});
