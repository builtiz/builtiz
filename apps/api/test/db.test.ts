import { createDb, logText } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers.js';

describe('database pool', () => {
  it('survives the database dropping its idle connections, and keeps answering', async () => {
    const handle = createDb(testDatabaseUrl(), 2, 'builtiz-pool-test');
    const admin = createDb(testDatabaseUrl(), 1);
    try {
      // Open two connections and leave them idle in the pool.
      await Promise.all([handle.pool.query('select pg_sleep(0.05)'), handle.pool.query('select pg_sleep(0.05)')]);
      expect(handle.pool.idleCount).toBe(2);

      // What a database restart or a pooler failover does to idle connections.
      const killed = await admin.pool.query(
        `select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where application_name = 'builtiz-pool-test'`,
      );
      expect(killed.rows[0].n).toBe(2);
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Without an error handler the pool's 'error' event would have crashed the process by now.
      const result = await handle.pool.query('select 1 as ok');
      expect(result.rows[0].ok).toBe(1);
    } finally {
      await handle.pool.end();
      await admin.pool.end();
    }
  });
});

describe('log lines for database errors', () => {
  it('say what went wrong without the statement or its values', async () => {
    const { db, pool } = createDb(testDatabaseUrl(), 1);
    try {
      const error = await db
        .execute(sql`select ${'a private post'}::text, 1 / 0`)
        .then(() => undefined, (e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('a private post');
      const line = logText(error);
      expect(line).toBe('division by zero');
    } finally {
      await pool.end();
    }
  });
});
