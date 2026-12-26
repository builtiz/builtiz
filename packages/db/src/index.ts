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

/** Only a pool can dispatch concurrent queries to separate connections. */
export function isPooled(db: TxDatabase): db is Database {
  return '$client' in db && db.$client instanceof pg.Pool;
}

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
  pool.on('error', () => {
    console.error('[db] idle connection lost; the pool will open another');
  });
  // pg-pool removes its idle error listener on checkout. If Postgres drops the
  // connection between statements in a transaction, the client emits 'error'
  // itself. Keep the process alive while the caller gets a rejected query and
  // releases the failed client. Never log the driver's private details.
  const connectionLost = () => console.error('[db] checked-out connection lost; the pool will open another');
  pool.on('acquire', (client) => client.on('error', connectionLost));
  pool.on('release', (_error, client) => client.removeListener('error', connectionLost));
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

/** How a migration run is limited, and where its migrations are. The defaults are the hosted copy's. */
export interface MigrationOptions {
  /** Waiting for a lock on a table, per statement. A migration that waits makes every later query on that table wait too. */
  lockTimeoutMs?: number;
  /**
   * Running one statement. A migration that rightly needs longer writes `SET LOCAL statement_timeout = 0;`, which
   * lifts the limit for the rest of the run: every pending migration shares the one transaction.
   */
  statementTimeoutMs?: number;
  /** How many times the whole run is tried when a lock was not given in time, or Postgres ended it to break a deadlock. */
  attempts?: number;
  /** The pause between two tries. */
  retryDelayMs?: number;
  folder?: string;
  migrationsSchema?: string;
  migrationsTable?: string;
  log?: (line: string) => void;
}

export const MIGRATION_LIMITS = {
  lockTimeoutMs: 5_000,
  statementTimeoutMs: 10 * 60_000,
  attempts: 5,
  retryDelayMs: 10_000,
} as const;

/** Postgres' own code for an error, also when Drizzle's query error wraps it. */
function postgresCode(error: unknown): string | undefined {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

const LOCK_NOT_AVAILABLE = '55P03';
const DEADLOCK_DETECTED = '40P01';
const QUERY_CANCELED = '57014';

/**
 * Applies the migrations not yet applied, all in one transaction: a run that fails changes nothing (but for
 * the migrations' own record table, made first when it is missing), so it can be run again. A migration that needs a lock an open transaction holds would wait for it, and every later query
 * on that table would wait behind the migration: the app hangs while it looks healthy. So the wait is limited
 * (`lock_timeout`), the run is tried a few times, and then it fails, which fails the deploy and leaves the
 * version that is running in place. The limits are set on the session, so the address must be a session
 * connection, never a transaction pooler: Supabase's (port 6543) is refused, and one on another port is not
 * recognised, so a self-hosted copy behind such a pooler gives migrations a direct address.
 */
export async function runMigrations(connectionString: string, options: MigrationOptions = {}): Promise<void> {
  const { lockTimeoutMs, statementTimeoutMs, attempts, retryDelayMs } = { ...MIGRATION_LIMITS, ...options };
  const log = options.log ?? ((line: string) => console.log(line));
  let port = '';
  try {
    port = new URL(connectionString).port;
  } catch {
    // Not a URL: the database client reports that itself, without the value.
  }
  if (port === '6543') {
    throw new Error(
      'Migrations were given the transaction pooler (port 6543). Give them the direct connection (port 5432), in DIRECT_DATABASE_URL: their time limits are set on the session, and the pooler keeps none.',
    );
  }
  // Our own wait for a reply is off (queryTimeoutMs: 0): the database's limits below end a statement with a clear answer.
  const { pool } = createDb(connectionString, 1, 'builtiz-migrate', { queryTimeoutMs: 0 });
  try {
    for (let attempt = 1; ; attempt += 1) {
      const client = await pool.connect();
      let failure: unknown;
      try {
        await client.query(`SET lock_timeout = ${Math.trunc(lockTimeoutMs)}; SET statement_timeout = ${Math.trunc(statementTimeoutMs)}`);
        await migrate(drizzle(client, { schema }), {
          migrationsFolder: options.folder ?? migrationsFolder,
          ...(options.migrationsSchema ? { migrationsSchema: options.migrationsSchema } : {}),
          ...(options.migrationsTable ? { migrationsTable: options.migrationsTable } : {}),
        });
        return;
      } catch (error) {
        failure = error;
      } finally {
        // Never reused: the next try sets its limits on a new session.
        client.release(true);
      }
      const code = postgresCode(failure);
      if (code === QUERY_CANCELED) {
        throw new Error(
          `A migration's statement was stopped: it ran longer than ${Math.trunc(statementTimeoutMs)} ms, or someone cancelled it. Nothing was changed. A migration that needs longer lifts the limit for the rest of the run: SET LOCAL statement_timeout = 0;`,
          { cause: failure },
        );
      }
      if (code !== LOCK_NOT_AVAILABLE && code !== DEADLOCK_DETECTED) throw failure;
      const what = code === DEADLOCK_DETECTED ? 'was ended by Postgres to break a deadlock' : `waited more than ${Math.trunc(lockTimeoutMs)} ms for a lock`;
      if (attempt >= attempts) {
        throw new Error(
          `A migration ${what}, ${attempts} ${attempts === 1 ? 'time' : 'times'}. Nothing was changed. Another connection holds a lock on a table it changes: find it in pg_stat_activity (an open transaction), then run the migrations again.`,
          { cause: failure },
        );
      }
      log(`[migrate] ${what} (try ${attempt} of ${attempts}); nothing was changed, trying again in ${Math.round(retryDelayMs / 1000)} s`);
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  } finally {
    await pool.end();
  }
}
