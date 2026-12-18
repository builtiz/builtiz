import { startBlueskyStandIn, type BlueskyStandIn, type StandInAccount } from '@builtiz/connectors/testing';
import { isPictureRead } from '@builtiz/contracts';
import { callLimits, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRemembered } from '../src/call-limit.js';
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


const refresh = (person: TestPerson, id: string) => person.agent.post(`/api/social-accounts/${id}/picture/refresh`);

describe('refreshing a selected photo', () => {
  it.each([FIRST, null])('reads a connected account even with a cached address of %s', async (avatarUrl) => {
    const person = await api.person();
    const id = await connected(person);
    await handle.db.update(socialAccounts).set({ avatarUrl }).where(eq(socialAccounts.id, id));
    const original = await saved(id);
    builder.avatar = CHANGED;
    expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: CHANGED } });
    expect(await saved(id)).toMatchObject({ avatarUrl: CHANGED, profileReadAt: original.profileReadAt, status: 'connected' });
  });

  it('does not read an account for another owner, a broken id, a disconnected row or an unsupported network', async () => {
    const owner = await api.person();
    const stranger = await api.person();
    const id = await connected(owner);
    const active = await saved(id);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture');
    const xRead = vi.fn(async () => CHANGED);
    const x = networks.connectors.x;
    const oldXRead = x.readPicture;
    x.readPicture = xRead;
    try {
      const cases: Array<[TestPerson, string]> = [[stranger, id], [owner, 'not-a-row'], [owner, 'bfa3e122-1b4b-40c3-8a1a-bbb287622893']];
      for (const [person, rowId] of cases) {
        expect((await refresh(person, rowId).expect(200)).body).toEqual({ socialAccount: null });
      }
      await owner.agent.delete(`/api/social-accounts/${id}`).expect(200);
      expect((await refresh(owner, id).expect(200)).body).toEqual({ socialAccount: null });
      await handle.db.update(socialAccounts).set({ status: 'connected', network: 'x' }).where(eq(socialAccounts.id, id));
      expect((await refresh(owner, id).expect(200)).body).toEqual({ socialAccount: null });
      expect(read).not.toHaveBeenCalled();
      expect(xRead).not.toHaveBeenCalled();
      expect((await handle.db.select().from(callLimits)).some(({ key }) => key === `picture:${id}` || key === `picture-refresh:${id}`)).toBe(false);
      expect((await saved(id)).avatarUrl).toBe(active.avatarUrl);
    } finally {
      if (oldXRead) x.readPicture = oldXRead;
      else delete x.readPicture;
      read.mockRestore();
    }
  });

  it.each([true, false])('keeps the manual and automatic allowances separate in either order (%s)', async (requestFirst) => {
    const person = await api.person();
    const id = await connected(person);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockResolvedValue(FIRST);
    try {
      const first = requestFirst ? refresh(person, id) : failed(person, FIRST);
      const second = requestFirst ? () => failed(person, FIRST) : () => refresh(person, id);
      expect((await first.expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: FIRST } });
      expect((await second().expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: FIRST } });
      expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
      const refused = (await refresh(person, id).expect(200)).body;
      expect(refused).toEqual({ socialAccount: null, retryAfterSeconds: expect.any(Number) });
      expect(refused.retryAfterSeconds).toBeGreaterThan(3590);
      expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
    }
  });

  it('can refresh the photo after an automatic repair failed at the provider', async () => {
    const person = await api.person();
    const id = await connected(person);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture')
      .mockRejectedValueOnce(new Error('temporary failure')).mockResolvedValueOnce(CHANGED);
    try {
      expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
      expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: CHANGED } });
      expect((await saved(id)).avatarUrl).toBe(CHANGED);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
    }
  });

  it.each([CHANGED, FIRST])('discards a slow automatic repair after a manual refresh saved %s', async (avatarUrl) => {
    const person = await api.person();
    const id = await connected(person);
    const before = await saved(id);
    let manual: unknown;
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockImplementationOnce(async () => {
      manual = (await refresh(person, id).expect(200)).body;
      return 'https://cdn.example.test/stale.png';
    }).mockResolvedValueOnce(avatarUrl);
    try {
      const repair = await failed(person, FIRST).expect(200);
      expect(manual).toEqual({ socialAccount: { id, avatarUrl } });
      expect(repair.body).toEqual({ socialAccount: null });
      expect(await saved(id)).toMatchObject({ avatarUrl, profileReadAt: before.profileReadAt });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
    }
  });

  it('reports the remaining wait only to the owner, then resets the manual allowance independently', async () => {
    const person = await api.person();
    const stranger = await api.person();
    const id = await connected(person);
    const manual = eq(callLimits.key, `picture-refresh:${id}`);
    await failed(person, FIRST).expect(200);
    await refresh(person, id).expect(200);
    await handle.db.update(callLimits).set({ windowStartedAt: sql`now() - interval '59 minutes'` }).where(manual);
    const refused = (await refresh(person, id).expect(200)).body;
    expect(refused.retryAfterSeconds).toBeGreaterThan(55);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect((await refresh(stranger, id).expect(200)).body).toEqual({ socialAccount: null });
    await handle.db.update(callLimits).set({ windowStartedAt: sql`now() - interval '61 minutes'` }).where(manual);
    forgetRemembered(handle.db);
    builder.avatar = CHANGED;
    expect((await failed(person, FIRST).expect(200)).body).toEqual({ socialAccount: null });
    expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: CHANGED } });
  });

  it('limits concurrent tabs to one manual provider call and tells the other tab when to retry', async () => {
    const person = await api.person();
    const id = await connected(person);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockResolvedValue(CHANGED);
    try {
      const results = await Promise.all([refresh(person, id).expect(200), refresh(person, id).expect(200)]);
      expect(results.map(({ body }) => body)).toEqual(expect.arrayContaining([
        { socialAccount: { id, avatarUrl: CHANGED } },
        { socialAccount: null, retryAfterSeconds: expect.any(Number) },
      ]));
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });

  it('preserves the photo when a read fails and omits provider error details from replies and logging', async () => {
    const person = await api.person();
    const id = await connected(person);
    const secret = 'sample-private-provider-token-792741';
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockRejectedValue(new Error(secret));
    try {
      expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: null });
      expect((await saved(id)).avatarUrl).toBe(FIRST);
      expect(error.mock.calls).toContainEqual(['[pictures] a bluesky picture could not be read again']);
      expect(JSON.stringify(error.mock.calls)).not.toContain(secret);
      expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: null, retryAfterSeconds: expect.any(Number) });
      expect(read).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
      error.mockRestore();
    }
  });

  it.each([true, false])('discards both requested and repair results when a reconnect saved the same URL (%s)', async (requested) => {
    const person = await api.person();
    const id = await connected(person);
    // Force the transaction clock behind the stored profile time, so assigning now() alone would go backward.
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() + interval '1 day'` }).where(eq(socialAccounts.id, id));
    const before = await saved(id);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockImplementationOnce(async () => {
      expect(await connected(person)).toBe(id);
      return CHANGED;
    });
    try {
      const request = requested ? refresh(person, id) : failed(person, FIRST);
      expect((await request.expect(200)).body).toEqual({ socialAccount: null });
      const after = await saved(id);
      expect(after.avatarUrl).toBe(FIRST);
      expect(after.profileReadAt.getTime()).toBe(before.profileReadAt.getTime() + 1);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });

  it('discards an in-flight requested photo when the account is disconnected', async () => {
    const person = await api.person();
    const id = await connected(person);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockImplementationOnce(async () => {
      await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
      return CHANGED;
    });
    try {
      expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: null });
      expect(await saved(id)).toMatchObject({ status: 'disconnected', avatarUrl: FIRST });
    } finally {
      read.mockRestore();
    }
  });
});

describe('photo refresh responses from the provider', () => {
  it.each([true, false])('keeps the last photo after an invalid HTTP 200 (%s)', async (requested) => {
    const person = await api.person();
    const id = await connected(person);
    const body = requested
      ? Buffer.from(JSON.stringify({ did: 'did:plc:different', handle: 'someone-else.test', avatar: CHANGED }))
      : Buffer.from('<html>temporarily unavailable</html>');
    const http = networks.base.http;
    const original = http.request.bind(http);
    const request = vi.spyOn(http, 'request').mockImplementation((incoming) => incoming.url.includes('/app.bsky.actor.getProfile')
      ? Promise.resolve({ status: 200, headers: {}, body })
      : original(incoming));
    try {
      const result = requested ? refresh(person, id) : failed(person, FIRST);
      expect((await result.expect(200)).body).toEqual({ socialAccount: null });
      expect(request).toHaveBeenCalledTimes(1);
      expect((await saved(id)).avatarUrl).toBe(FIRST);
    } finally {
      request.mockRestore();
    }
  });
});


describe('picture addresses the web app can display', () => {
  it.each([
    ['manual', 'https://192.0.2.1/photo.png'],
    ['manual', 'https://[2001:db8::1]/photo.png'],
    ['manual', 'https://cdn.example.test:8443/photo.png'],
    ['repair', 'https://0x7f.1/photo.png'],
    ['repair', 'https://[2001:db8::1]/photo.png'],
    ['repair', 'https://cdn.example.test:8443/photo.png'],
  ])('keeps the cached photo when %s gets %s', async (kind, url) => {
    const person = await api.person();
    const id = await connected(person);
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockResolvedValue(url);
    try {
      const request = kind === 'manual' ? refresh(person, id) : failed(person, FIRST);
      expect((await request.expect(200)).body).toEqual({ socialAccount: null });
      expect(read).toHaveBeenCalledOnce();
      expect((await saved(id)).avatarUrl).toBe(FIRST);
    } finally {
      read.mockRestore();
    }
  });

  it('accepts a named HTTPS host on the default port', async () => {
    const person = await api.person();
    const id = await connected(person);
    const url = 'https://cdn.example.test:443/updated.png';
    const read = vi.spyOn(networks.connectors.bluesky, 'readPicture').mockResolvedValue(url);
    try {
      expect((await refresh(person, id).expect(200)).body).toEqual({ socialAccount: { id, avatarUrl: url } });
      expect((await saved(id)).avatarUrl).toBe(url);
    } finally {
      read.mockRestore();
    }
  });
});

describe('picture response validation', () => {
  it('accepts existing replies and a positive whole wait only when no picture was read', () => {
    const account = { id: 'connected', avatarUrl: FIRST };
    expect(isPictureRead({ socialAccount: account })).toBe(true);
    expect(isPictureRead({ socialAccount: null })).toBe(true);
    expect(isPictureRead({ socialAccount: null, retryAfterSeconds: 1 })).toBe(true);
    expect(isPictureRead({ socialAccount: account, retryAfterSeconds: 1 })).toBe(false);
    for (const retryAfterSeconds of [null, 0, -1, 1.5, '1', true, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(isPictureRead({ socialAccount: null, retryAfterSeconds })).toBe(false);
    }
  });
});
