import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.js';

export * from './schema.js';
export { schema };

export type Database = NodePgDatabase<typeof schema> & { $client: pg.Pool };

/** A Drizzle handle bound to one open transaction. */
export type TxDatabase = NodePgDatabase<typeof schema>;

/** Runs raw SQL on a connection. Lets another library write inside our transaction. */
export interface SqlExecutor {
  executeSql(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
}

/**
 * Runs `fn` in one transaction on one connection. `db` and `executor` both
 * write inside it, so either everything they wrote is committed or none of it.
 */
export async function inTransaction<T>(
  db: Database,
  fn: (tx: { db: TxDatabase; executor: SqlExecutor }) => Promise<T>,
): Promise<T> {
  const client = await db.$client.connect();
  try {
    await client.query('BEGIN');
    const executor: SqlExecutor = {
      executeSql: (text, values) => client.query(text, values),
    };
    const result = await fn({ db: drizzle(client, { schema }), executor });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * One pool per process. `max` stays small: the queue keeps its own pool.
 * `applicationName` names the connections in pg_stat_activity (builtiz-api, builtiz-worker).
 */
export function createDb(connectionString: string, max = 5, applicationName?: string): DbHandle {
  const pool = new pg.Pool({ connectionString, max, ...(applicationName ? { application_name: applicationName } : {}) });
  // An idle connection the database drops (a restart, a pooler failover) is reported here.
  // The pool discards it and opens a new one on the next query; without a listener the
  // process would crash instead.
  pool.on('error', (error) => {
    console.error(`[db] idle connection lost: ${error.message}`);
  });
  return { db: drizzle(pool, { schema }), pool };
}

export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

export async function runMigrations(connectionString: string): Promise<void> {
  const { db, pool } = createDb(connectionString, 1);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}
