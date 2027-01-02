import { socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readBilling } from '../src/billing/plans.js';
import { createNetworks } from '../src/networks/networks.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

const gated = ['instagram', 'youtube', 'tiktok', 'threads'] as const;
// Sign-in starts only build a redirect. Never follow it, and never contact a provider.
const request = vi.fn(async () => { throw new Error('Unexpected provider request'); });
const networks = createNetworks({
  TOKEN_KEYS: TEST_TOKEN_KEYS,
  INSTAGRAM_APP_ID: 'test', INSTAGRAM_APP_SECRET: 'test', INSTAGRAM_CONFIG_ID: 'test', INSTAGRAM_OFFERED: 'off',
  YOUTUBE_CLIENT_ID: 'test', YOUTUBE_CLIENT_SECRET: 'test', YOUTUBE_OFFERED: 'off',
  TIKTOK_CLIENT_KEY: 'test', TIKTOK_CLIENT_SECRET: 'test', TIKTOK_OFFERED: 'off',
  THREADS_APP_ID: 'test', THREADS_APP_SECRET: 'test', THREADS_OFFERED: 'off',
}, { request });
let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue, { networks });
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

describe('network availability after a test ends', () => {
  for (const network of gated) it(`returns from ${network} without contacting it again if the offer closes`, async () => {
    const { accountId, agent } = await api.person();
    const start = async () => {
      const { body } = await agent.post(`/api/social-accounts/${network}/start`).send({ returnPath: '/calendar' }).expect(200);
      const state = new URL(body.address).searchParams.get('state');
      if (!state) throw new Error('Sign-in did not start');
      return `/api/social-accounts/${network}/return?state=${encodeURIComponent(state)}`;
    };
    networks.offeredOnlyTo = { [network]: [accountId] };
    const [success, denied, canceled] = await Promise.all([start(), start(), start()]).finally(() => { networks.offeredOnlyTo = {}; });
    for (const [path, problem] of [
      [success + '&code=sample', 'not_offered'],
      [denied + '&error=server_error', 'not_offered'],
      [canceled + '&error=access_denied', 'canceled'],
    ] as const) {
      const response = await agent.get(path).expect(303);
      const url = new URL(response.headers.location!);
      expect(url.pathname).toBe('/calendar');
      expect(url.searchParams.get('problem')).toBe(problem);
      if (problem === 'not_offered') expect(Object.fromEntries(url.searchParams)).toEqual({ network, problem });
    }
    expect(request).not.toHaveBeenCalled();
    expect((await agent.get('/api/social-accounts').expect(200)).body.accounts).toHaveLength(0);
  });

  for (const network of gated) it(`keeps ${network} limits for an existing Free profile without offering another connection`, async () => {
    const person = await api.person();
    const accountId = person.accountId;
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: accountId });
    const list = async () => (await person.agent.get('/api/social-accounts').expect(200)).body;
    const start = (socialAccountId?: string) => person.agent.post(`/api/social-accounts/${network}/start`).send({ socialAccountId });
    networks.offeredOnlyTo = { [network]: [accountId] };
    try {
      const tester = await list();
      expect(tester.offered).toContain(network);
      expect(tester.counted).toContain(network);
      expect(tester.privateOnly).toEqual(network === 'tiktok' ? ['tiktok'] : undefined);
      await start().expect(200);
    } finally {
      networks.offeredOnlyTo = {};
    }
    const before = await list();
    expect(before.offered).not.toContain(network);
    expect(before.counted).not.toContain(network);
    expect(before.privateOnly).toBeUndefined();
    await start().expect(503);
    const [row] = await handle.db.insert(socialAccounts).values({ accountId, network, networkAccountId: 'room', handle: 'reading-room' }).returning();
    const active = await list();
    expect(active.offered).not.toContain(network);
    expect(active.counted).toContain(network);
    expect(active.privateOnly).toEqual(network === 'tiktok' ? ['tiktok'] : undefined);
    await start(row!.id).expect(200);
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, row!.id));
    const gone = await list();
    expect(gone.counted).not.toContain(network);
    expect(gone.privateOnly).toBeUndefined();
    await start(row!.id).expect(503);
  });

  it('keeps Instagram’s own check once per network without plan limits or a new offer', async () => {
    networks.billing = undefined;
    const { accountId, agent } = await api.person();
    await handle.db.insert(socialAccounts).values(['room', 'library'].map((handle) => ({
      accountId, network: 'instagram' as const, networkAccountId: handle, handle,
    })));
    const { body } = await agent.get('/api/social-accounts').expect(200);
    expect(body.offered).not.toContain('instagram');
    expect(body.counted).toEqual(['instagram']);
  });
});
