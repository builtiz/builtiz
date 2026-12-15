import { startBlueskyStandIn, type BlueskyStandIn, type StandInAccount } from '@builtiz/connectors/testing';
import { callLimits, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * A social account's picture that stopped loading in the person's browser is read again from the network, once: Meta's
 * and TikTok's addresses are signed and end within days, and a Bluesky picture changes address when the person changes it.
 */
let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: BlueskyStandIn;
let networks: Networks;
let builder: StandInAccount;

const APP_PASSWORD = 'cana-ryap-ppas-swrd';
const FIRST = 'https://cdn.example.test/first.png';
const CHANGED = 'https://cdn.example.test/changed.png';

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startBlueskyStandIn();
  builder = stand.addAccount('builder.test', APP_PASSWORD, 'Bea Builder');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  builder.avatar = FIRST;
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${callLimits} cascade`);
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

async function connected(person: TestPerson): Promise<string> {
  const answer = await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect(answer.body.account.avatarUrl).toBe(FIRST);
  return answer.body.account.id as string;
}
const failed = (person: TestPerson, avatarUrl: unknown) => person.agent.post('/api/social-accounts/picture').send({ avatarUrl });
const saved = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;

describe('a picture that stopped loading', () => {
  it('is read again from the network and saved, so the row shows the picture the person has now', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = CHANGED;
    const answer = await failed(person, FIRST);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ socialAccount: { id, avatarUrl: CHANGED } });
    expect((await saved(id)).avatarUrl).toBe(CHANGED);
    const list = await person.agent.get('/api/social-accounts').expect(200);
    expect(list.body.accounts[0].avatarUrl).toBe(CHANGED);
  });

  it('is safe sent twice: the second names an address no longer saved, and nothing is read', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = CHANGED;
    await failed(person, FIRST).expect(200);
    builder.avatar = 'https://cdn.example.test/third.png';
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    expect((await saved(id)).avatarUrl).toBe(CHANGED);
  });

  it('saves no picture when the account shows none now: the network mark stands, and it is not asked again', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = null;
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: null } });
    expect((await saved(id)).avatarUrl).toBeNull();
  });

  it('is read at most once an hour per account, so a browser that cannot load any picture never keeps asking', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = FIRST;
    // The network still answers the same address (it loads elsewhere; this browser blocks it): saved as it is.
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: FIRST } });
    builder.avatar = CHANGED;
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    expect((await saved(id)).avatarUrl).toBe(FIRST);
  });

  it("never reads or changes another person's account: an address that is not theirs changes nothing", async () => {
    const owner = await api.person();
    const id = await connected(owner);
    const stranger = await api.person();
    builder.avatar = CHANGED;
    expect((await failed(stranger, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    expect((await saved(id)).avatarUrl).toBe(FIRST);
  });

  it('leaves the picture and the account as they were when the network refuses: still connected, nothing held', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = CHANGED;
    stand.expirePasses();
    stand.endSignIns();
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    const row = await saved(id);
    expect(row.avatarUrl).toBe(FIRST);
    expect(row.status).toBe('connected');
  });

  it('never reads a disconnected account', async () => {
    const person = await api.person();
    const id = await connected(person);
    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    builder.avatar = CHANGED;
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
  });

  it('never puts a picture back on an account disconnected while the network was being read', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = CHANGED;
    const connector = networks.connectors.bluesky;
    const read = connector.readPicture!.bind(connector);
    connector.readPicture = async (ctx) => {
      const picture = await read(ctx);
      // A real Disconnect: Bluesky's keeps the name and the picture with the posts.
      await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
      return picture;
    };
    try {
      expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    } finally {
      connector.readPicture = read;
    }
    const row = await saved(id);
    expect(row.status).toBe('disconnected');
    expect(row.avatarUrl).toBe(FIRST);
  });

  it('never overwrites a picture a reconnect saved while the network was being read', async () => {
    const person = await api.person();
    const id = await connected(person);
    builder.avatar = CHANGED;
    const connector = networks.connectors.bluesky;
    const read = connector.readPicture!.bind(connector);
    connector.readPicture = async (ctx) => {
      await read(ctx);
      // A reconnect meanwhile saved what the network shows then.
      await handle.db.update(socialAccounts).set({ avatarUrl: 'https://cdn.example.test/reconnect.png' }).where(eq(socialAccounts.id, id));
      return 'https://cdn.example.test/stale.png';
    };
    try {
      expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    } finally {
      connector.readPicture = read;
    }
    expect((await saved(id)).avatarUrl).toBe('https://cdn.example.test/reconnect.png');
  });

  it('answers a plain sentence for a body that names no address', async () => {
    const person = await api.person();
    for (const body of [{}, { avatarUrl: 5 }, { avatarUrl: '' }, { avatarUrl: 'x'.repeat(3000) }, { avatarUrl: 'https://a.test/\u0000.png' }]) {
      const answer = await person.agent.post('/api/social-accounts/picture').send(body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(answer.body.message).toMatch(/Nothing was changed\./);
    }
  });
});
