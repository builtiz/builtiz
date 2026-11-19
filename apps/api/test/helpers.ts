import { createDb, posts, runMigrations, type DbHandle } from '@builtiz/db';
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

export async function freshDb(): Promise<DbHandle> {
  const url = testDatabaseUrl();
  await runMigrations(url);
  const handle = createDb(url);
  await handle.db.execute(sql`truncate table ${posts}`);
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
