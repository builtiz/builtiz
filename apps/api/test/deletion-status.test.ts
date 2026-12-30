import { accounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
let queue: Queue;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  await forgetEveryone(handle);
});

afterAll(async () => {
  await queue?.stop();
  await handle?.pool.end();
});

it('tells only the affected account that posting is paused for deletion', async () => {
  const api = await testApp(handle, queue);
  try {
    const owner = await api.person('deletion-owner@builtiz.test');
    const other = await api.person('other-person@builtiz.test');
    expect((await owner.agent.get('/api/me').expect(200)).body.deletionPending).toBe(false);
    await handle.db.update(accounts).set({ deletionRequestedAt: new Date('2026-12-29T10:00:00Z') }).where(eq(accounts.id, owner.accountId));
    const me = (await owner.agent.get('/api/me').expect(200)).body;
    expect(me.deletionPending).toBe(true);
    expect(me.deletionRequestedAt).toBeUndefined();
    expect((await other.agent.get('/api/me').expect(200)).body.deletionPending).toBe(false);
  } finally {
    await api.close();
  }
});
