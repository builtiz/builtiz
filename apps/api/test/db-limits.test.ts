import { createDb, inTransaction, posts, type DbHandle } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFreezableProxy, type FreezableProxy } from '../loadtest/freezable-proxy.js';
import { freshDb, seedPost, testDatabaseUrl } from './helpers.js';

let direct: DbHandle;
let proxy: FreezableProxy;

beforeAll(async () => {
  direct = await freshDb();
  proxy = await startFreezableProxy(testDatabaseUrl());
});

afterAll(async () => {
  proxy.unfreeze();
  await proxy.close();
  await direct.pool.end();
});

const fast = { connectionTimeoutMs: 500, queryTimeoutMs: 500, lockTimeoutMs: 300, statementTimeoutMs: 2_000 };

describe('database time limits', () => {
  it('fails a statement on a frozen connection within the limit, and works again afterwards', async () => {
    const handle = createDb(proxy.url, 2, 'limits-query', fast);
    try {
      expect((await handle.pool.query('select 1 as ok')).rows[0].ok).toBe(1);
      proxy.freeze();
      const started = Date.now();
      await expect(handle.pool.query('select 1')).rejects.toThrow(/timeout/i);
      expect(Date.now() - started).toBeLessThan(2_000);
      proxy.unfreeze();
      expect((await handle.pool.query('select 1 as ok')).rows[0].ok).toBe(1);
    } finally {
      proxy.unfreeze();
      await handle.pool.end();
    }
  });

  it('gives up connecting to a frozen database within the limit', async () => {
    const handle = createDb(proxy.url, 2, 'limits-connect', fast);
    try {
      proxy.freeze();
      const started = Date.now();
      await expect(handle.pool.query('select 1')).rejects.toThrow(/timeout/i);
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      proxy.unfreeze();
      await handle.pool.end();
    }
  });

  it('throws away the connection of a transaction that froze, so the pool keeps working', async () => {
    const handle = createDb(proxy.url, 1, 'limits-tx', fast);
    try {
      await expect(
        inTransaction(handle.db, async ({ db }) => {
          await db.execute(sql`select 1`);
          proxy.freeze();
          await db.execute(sql`select 2`);
        }),
      ).rejects.toThrow();
      proxy.unfreeze();
      // The pool holds one connection at most: if the frozen one were still in it, this would hang.
      const result = await inTransaction(handle.db, async ({ db }) => db.execute(sql`select 3 as ok`));
      expect(result.rows[0]!.ok).toBe(3);
    } finally {
      proxy.unfreeze();
      await handle.pool.end();
    }
  });

  it('stops waiting for a locked row after the limit, inside a transaction', async () => {
    const post = await seedPost(direct, { text: 'locked', publishAt: new Date() });
    // The connection's own limit sits far behind the lock's, so a busy machine cannot let it answer first.
    const waiter = createDb(testDatabaseUrl(), 1, 'limits-lock', { ...fast, queryTimeoutMs: 1_500 });
    const holder = await direct.pool.connect();
    try {
      await holder.query('begin');
      await holder.query('update posts set attempts = attempts + 1 where id = $1', [post!.id]);
      const started = Date.now();
      const attempt = inTransaction(waiter.db, async ({ executor }) => {
        await executor.executeSql('update posts set attempts = attempts + 1 where id = $1', [post!.id]);
      });
      await expect(attempt).rejects.toMatchObject({ code: '55P03' });
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      await holder.query('rollback');
      holder.release();
      await waiter.pool.end();
    }
  });
});
