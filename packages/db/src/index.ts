import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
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
  const limits = limitsOf.get(db.$client) ?? DEFAULT_LIMITS;
  // A connection whose statement timed out may still be busy with it: it is destroyed, never reused.
  let broken = false;
  try {
    // SET LOCAL lasts for this transaction only, so it also works through a transaction pooler.
    await client.query(
      `BEGIN; SET LOCAL lock_timeout = ${Math.trunc(limits.lockTimeoutMs)}; SET LOCAL statement_timeout = ${Math.trunc(limits.statementTimeoutMs)}`,
    );
    const executor: SqlExecutor = {
      executeSql: (text, values) => client.query(text, values),
    };
    const result = await fn({ db: drizzle(client, { schema }), executor });
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (isClientTimeout(error)) {
      broken = true;
    } else {
      await client.query('ROLLBACK').catch(() => {
        broken = true;
      });
    }
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * How long a database call may take. A call that hangs (a frozen database, a dead
 * network path) fails at the limit instead of holding its caller forever.
 */
export interface DbLimits {
  /** Waiting for a free connection, or for a new one to open. 0 means no limit. */
  connectionTimeoutMs?: number;
  /** Waiting for one statement's reply, measured here. 0 means no limit. */
  queryTimeoutMs?: number;
  /** Inside a transaction: waiting for a lock, measured by the database. */
  lockTimeoutMs?: number;
  /** Inside a transaction: running one statement, measured by the database. */
  statementTimeoutMs?: number;
}

/** The database's own limit is shorter than ours, so when both could fire, its clear answer wins. */
export const DEFAULT_LIMITS: Required<DbLimits> = {
  connectionTimeoutMs: 10_000,
  queryTimeoutMs: 15_000,
  lockTimeoutMs: 5_000,
  statementTimeoutMs: 10_000,
};

const limitsOf = new WeakMap<pg.Pool, Required<DbLimits>>();

/** True for node-postgres' own "no reply in time" error, also when another error wraps it. */
function isClientTimeout(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (e.message === 'Query read timeout') return true;
  }
  return false;
}

/**
 * An error's text for a log line. Drizzle's query errors put the whole statement and its
 * values (a post's text, for one) in their message; the cause underneath says what went
 * wrong without them.
 */
export function logText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.message.startsWith('Failed query:') && error.cause instanceof Error ? error.cause.message : error.message;
}

export interface ConnectionSettings {
  connectionString: string;
  ssl?: { ca: string[]; rejectUnauthorized: true };
}

/** TLS options a connection string may carry; with a certificate set, ours win. */
const URL_TLS_OPTIONS = ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslpassword', 'uselibpqcompat'];

/**
 * How to reach Postgres. With `caFile` (DATABASE_CA_FILE, the hosted copy) every
 * connection uses TLS and checks the server's certificate against that file and
 * the usual public roots, whatever the address says. Without it (local, CI,
 * self-host) the address is used as given.
 */
export function connectionSettings(connectionString: string, caFile = process.env.DATABASE_CA_FILE): ConnectionSettings {
  if (!caFile) return { connectionString };
  let pem: string;
  try {
    pem = readFileSync(caFile, 'utf8');
  } catch {
    throw new Error(`DATABASE_CA_FILE points at ${caFile}, which could not be read.`);
  }
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error(`DATABASE_CA_FILE points at ${caFile}, which holds no certificate.`);
  }
  const url = new URL(connectionString);
  for (const option of URL_TLS_OPTIONS) url.searchParams.delete(option);
  return { connectionString: url.toString(), ssl: { ca: [...rootCertificates, pem], rejectUnauthorized: true } };
}

/**
 * One pool per process. `max` stays small: the queue keeps its own pool.
 * `applicationName` names the connections in pg_stat_activity (builtiz-api, builtiz-worker).
 */
export function createDb(connectionString: string, max = 5, applicationName?: string, limits: DbLimits = {}): DbHandle {
  const resolved = { ...DEFAULT_LIMITS, ...limits };
  const pool = new pg.Pool({
    ...connectionSettings(connectionString),
    max,
    ...(applicationName ? { application_name: applicationName } : {}),
    connectionTimeoutMillis: resolved.connectionTimeoutMs,
    ...(resolved.queryTimeoutMs > 0 ? { query_timeout: resolved.queryTimeoutMs } : {}),
    // Lets the operating system notice a peer that has gone away without saying so.
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  limitsOf.set(pool, resolved);
  // An idle connection the database drops (a restart, a pooler failover) is reported here.
  // The pool discards it and opens a new one on the next query; without a listener the
  // process would crash instead.
  pool.on('error', (error) => {
    console.error(`[db] idle connection lost: ${error.message}`);
  });
  return { db: drizzle(pool, { schema }), pool };
}

export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/** The time stamp of the newest migration this build ships, from Drizzle's journal. */
function newestMigration(): number {
  const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
    entries: Array<{ when: number }>;
  };
  return Math.max(...journal.entries.map((entry) => entry.when));
}

/**
 * Whether the database has every migration this build ships. The host runs migrations
 * in the API's pre-deploy step while the worker starts on its own, so the worker asks
 * this before it touches a table: new code never runs against older tables.
 */
export async function migrationsApplied(db: Database): Promise<boolean> {
  // Two queries: Postgres resolves a table's name even in a branch that never runs.
  const table = await db.$client.query<{ present: boolean }>(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  );
  if (!table.rows[0]?.present) return false;
  const { rows } = await db.$client.query<{ last: string | null }>(
    'select max(created_at)::text as last from drizzle.__drizzle_migrations',
  );
  const last = rows[0]?.last;
  return last != null && Number(last) >= newestMigration();
}

export async function runMigrations(connectionString: string): Promise<void> {
  // A migration may rightly take long, so it has no statement limit.
  const { db, pool } = createDb(connectionString, 1, 'builtiz-migrate', { queryTimeoutMs: 0 });
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}
