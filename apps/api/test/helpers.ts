import { createDb, posts, runMigrations, type DbHandle } from '@builtiz/db';
import { installQueue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';

export function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Start Postgres (docker compose up -d) and set DATABASE_URL, as in .env.example.',
    );
  }
  return url;
}

/** Migrates, installs the queue, and empties the posts (attempts go with them) and every queued job. */
export async function freshDb(): Promise<DbHandle> {
  const url = testDatabaseUrl();
  await runMigrations(url);
  await installQueue(url);
  const handle = createDb(url, 12);
  await handle.db.execute(sql`truncate table ${posts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name in ('publish-post', 'check-post')`);
  return handle;
}

export async function waitFor<T>(check: () => Promise<T | undefined>, timeoutMs: number, stepMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/** Jobs queued for a post, read from pg-boss's table (tests only). */
export async function queuedJobs(handle: DbHandle, queue: string, postId: string): Promise<Array<{ state: string; startAfter: Date }>> {
  const result = await handle.pool.query(
    `select state::text, start_after from pgboss.job where name = $1 and data->>'postId' = $2 order by created_on`,
    [queue, postId],
  );
  return result.rows.map((r: { state: string; start_after: Date }) => ({ state: r.state, startAfter: r.start_after }));
}
