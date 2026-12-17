import { startTelegramStandIn, type TelegramStandIn } from '@builtiz/connectors/testing';
import { socialAccounts, socialAccountSecrets, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { callLimitsOf } from '../src/call-limit.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: TelegramStandIn;
let networks: Networks;
let next = 0;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startTelegramStandIn();
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TELEGRAM_DEV_URL: stand.url, TELEGRAM_OFFERED: 'on' });
  api = await testApp(handle, queue, { networks });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

async function connected(person: TestPerson) {
  const username = 'news_' + ++next;
  const bot = stand.addBot('studio_bot_' + next);
  const chat = stand.addChat({ type: 'channel', title: 'Studio updates', username });
  stand.addAdmin(bot, chat);
  const response = await person.agent.post('/api/social-accounts/telegram').send({ handle: '@' + username, botToken: bot.token }).expect(200);
  const id: string = response.body.account.id;
  return { id, chat, profile: { id, network: 'telegram', networkAccountId: String(chat.id), handle: username } };
}

const path = (id: string) => `/api/social-accounts/${id}/profile/check`;
const check = async (person: TestPerson, id: string) => (await person.agent.post(path(id)).expect(200)).body;
const saved = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;

describe('confirming the destination of a public handle', () => {
  it('returns only the confirmed identity and refuses a reassigned username without changing the connection', async () => {
    const person = await api.person();
    const { id, chat, profile } = await connected(person);
    const before = await saved(id);
    expect(await check(person, id)).toEqual({ profile });
    chat.username = 'renamed_news';
    stand.addChat({ type: 'channel', title: 'Other channel', username: profile.handle });
    expect(await check(person, id)).toEqual({ profile: null });
    expect(await saved(id)).toEqual(before);
    expect(stand.sends).toBe(0);
  });

  it('requires sign-in and checks the owner, connection and stored identity before contacting a network', async () => {
    const person = await api.person();
    const stranger = await api.person();
    const { id, profile } = await connected(person);
    const read = vi.spyOn(networks.base.http, 'request');
    await api.browser().post(path(id)).expect(401);
    await stranger.agent.post(path(id)).set('x-builtiz-account', person.accountId).expect(403);
    expect(await check(stranger, id)).toEqual({ profile: null });
    expect(await check(person, 'not-an-id')).toEqual({ profile: null });
    for (const change of [
      { status: 'disconnected' }, { status: 'needs_reconnecting' }, { handle: '' }, { handle: '   ' },
      { networkAccountId: '' }, { networkAccountId: 'forgotten:123' }, { network: 'x' },
    ] as const) {
      await handle.db.update(socialAccounts).set({ status: 'connected', network: 'telegram', handle: profile.handle, networkAccountId: profile.networkAccountId, ...change }).where(eq(socialAccounts.id, id));
      expect(await check(person, id)).toEqual({ profile: null });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('allows three concurrent checks per connection independently of picture repairs', async () => {
    const person = await api.person();
    const { id, profile } = await connected(person);
    const other = await connected(person);
    await callLimitsOf(handle.db).take(`picture:${id}`, 1, 3600);
    const read = vi.spyOn(networks.base.http, 'request');
    const answers = await Promise.all(Array.from({ length: 5 }, () => check(person, id)));
    expect(answers.filter((answer) => answer.profile)).toEqual(Array(3).fill({ profile }));
    expect(answers.filter((answer) => !answer.profile)).toEqual(Array(2).fill({ profile: null }));
    expect(read).toHaveBeenCalledTimes(3);
    expect(await check(person, other.id)).toEqual({ profile: other.profile });
  });

  it('keeps failures private and returns nothing after the stored sign-in disappears', async () => {
    const person = await api.person();
    const { id } = await connected(person);
    const before = await saved(id);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = vi.spyOn(networks.base.http, 'request').mockRejectedValueOnce(new Error('private refusal details'));
    expect(await check(person, id)).toEqual({ profile: null });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private refusal details');
    await handle.db.delete(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
    expect(await check(person, id)).toEqual({ profile: null });
    expect(read).toHaveBeenCalledTimes(1);
    expect(await saved(id)).toEqual(before);
  });

  it('does not use a new sign-in if a reconnect won before the secrets were read', async () => {
    const person = await api.person();
    const { id } = await connected(person);
    const limits = callLimitsOf(handle.db);
    const take = limits.take.bind(limits);
    const read = vi.spyOn(networks.base.http, 'request');
    let changed = false;
    vi.spyOn(limits, 'take').mockImplementation(async (...args) => {
      if (args[0] === `profile:${id}`) {
        await handle.db.update(socialAccounts).set({ profileReadAt: sql`${socialAccounts.profileReadAt} + interval '1 millisecond'` }).where(eq(socialAccounts.id, id));
        changed = true;
      }
      return take(...args);
    });
    expect(await check(person, id)).toEqual({ profile: null });
    expect(changed).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['owner', 'disconnect', 'reconnect', 'handle', 'network', 'identity', 'server'] as const)('discards a late confirmation after a change to %s', async (change) => {
    const person = await api.person();
    const { id } = await connected(person);
    const other = await api.person();
    const changes = {
      owner: { accountId: other.accountId },
      disconnect: { status: 'disconnected' },
      reconnect: { profileReadAt: sql`${socialAccounts.profileReadAt} + interval '1 millisecond'` },
      handle: { handle: 'other_name' },
      network: { network: 'threads' },
      identity: { networkAccountId: '-1001234567890' },
      server: { serverUrl: 'https://other.example.test' },
    } as const;
    const request = networks.base.http.request.bind(networks.base.http);
    let changed = false;
    vi.spyOn(networks.base.http, 'request').mockImplementationOnce(async (input) => {
      const answer = await request(input);
      await handle.db.update(socialAccounts).set(changes[change]).where(eq(socialAccounts.id, id));
      changed = true;
      return answer;
    });
    expect(await check(person, id)).toEqual({ profile: null });
    expect(changed).toBe(true);
  });
});
