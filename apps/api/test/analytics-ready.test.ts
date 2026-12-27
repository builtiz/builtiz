import { posthogDeleter, type DeleterSetup } from '@builtiz/analytics';
import { jobRuns, type DbHandle } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { markDeletionReady, READY_JOB, readDeletionReady, watchDeletionReady } from '../src/analytics-ready.js';
import { freshDb } from './helpers.js';

/**
 * The worker counts only while the API has said it can delete at PostHog (the review of #101: a worker with all three
 * keys must not count while the API, missing one, shows no switch). Against real Postgres; keys are made up.
 */

let handle: DbHandle;
const on: DeleterSetup = { kind: 'on', deleter: posthogDeleter({ key: 'test-personal-key', projectId: '7', apiHost: 'http://127.0.0.1:9' }) };

beforeAll(async () => {
  handle = await freshDb();
});
afterAll(async () => {
  await handle.pool.end();
});
beforeEach(async () => {
  await handle.db.delete(jobRuns).where(eq(jobRuns.name, READY_JOB));
});

describe('deletion available, from the API to the worker', () => {
  it('is no until the API, with the keys that delete and analytics on, marks it', async () => {
    expect(await readDeletionReady(handle.db)).toBe(false);
    await markDeletionReady(handle.db, on, false);
    expect(await readDeletionReady(handle.db)).toBe(false);
    await markDeletionReady(handle.db, on, true);
    expect(await readDeletionReady(handle.db)).toBe(true);
  });

  it('is no again once the API starts without a key, or its mark is older than 2 hours', async () => {
    await markDeletionReady(handle.db, on, true);
    await markDeletionReady(handle.db, { kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] }, true);
    expect(await readDeletionReady(handle.db)).toBe(false);
    await markDeletionReady(handle.db, on, true);
    await handle.db.execute(sql`update job_runs set last_run_at = now() - interval '121 minutes' where name = ${READY_JOB}`);
    expect(await readDeletionReady(handle.db)).toBe(false);
  });

  it('refuses a future deletion mark and recovers after a fresh report', async () => {
    await markDeletionReady(handle.db, on, true);
    await handle.db.execute(sql`update job_runs set last_run_at = now() + interval '1 hour' where name = ${READY_JOB}`);
    expect(await readDeletionReady(handle.db)).toBe(false);
    await markDeletionReady(handle.db, on, true);
    expect(await readDeletionReady(handle.db)).toBe(true);
  });

  it("the worker's watch answers no until its first reading, then says why in the log", async () => {
    await markDeletionReady(handle.db, on, true);
    const lines: string[] = [];
    const watch = watchDeletionReady(handle.db, (line) => lines.push(line));
    try {
      expect(watch.ready()).toBe(false);
      await expect.poll(() => watch.ready()).toBe(true);
      expect(lines).toEqual(['[analytics] the API can delete at PostHog: the worker counts.']);
    } finally {
      watch.stop();
    }
  });
});
