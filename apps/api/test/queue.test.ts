import { randomUUID } from 'node:crypto';
import type { DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, testDatabaseUrl, waitFor } from './helpers.js';

let handle: DbHandle;
const queues: Queue[] = [];

beforeAll(async () => {
  handle = await freshDb();
});

afterAll(async () => {
  await Promise.all(queues.map((q) => q.stop()));
  await handle.pool.end();
});

describe('the publish queue', () => {
  it('runs one job at a time per account, even with two workers, and several accounts at once', async () => {
    const inFlight = new Map<string, number>();
    const maxPerAccount = new Map<string, number>();
    let running = 0;
    let maxRunning = 0;
    const done = new Set<string>();
    const accountOf = new Map<string, string>();

    const handler = async ({ postId }: { postId: string }) => {
      const account = accountOf.get(postId)!;
      const n = (inFlight.get(account) ?? 0) + 1;
      inFlight.set(account, n);
      maxPerAccount.set(account, Math.max(maxPerAccount.get(account) ?? 0, n));
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 300));
      running -= 1;
      inFlight.set(account, n - 1);
      done.add(postId);
    };

    // Two workers, as during a deploy, each running up to 5 jobs at once.
    for (let i = 0; i < 2; i++) {
      const q = await createQueue(testDatabaseUrl(), { role: 'worker', pollingIntervalSeconds: 0.5, publishConcurrency: 5 });
      queues.push(q);
      await q.startPublishWorker(handler);
    }
    const sender = queues[0]!;
    const jobs: Array<[string, string]> = [];
    for (let i = 0; i < 6; i++) jobs.push([randomUUID(), 'busy-account']);
    for (let i = 0; i < 6; i++) jobs.push([randomUUID(), `account-${i}`]);
    for (const [postId, account] of jobs) {
      accountOf.set(postId, account);
      await sender.schedulePublish(postId, account, new Date());
    }

    await waitFor(async () => (done.size === jobs.length ? true : undefined), 30_000);
    expect(maxPerAccount.get('busy-account')).toBe(1);
    expect(maxRunning).toBeGreaterThan(1);
  });

  it('runs a post on one social account while a send on another hangs: lanes are per social account', async () => {
    await Promise.all(queues.splice(0).map((q) => q.stop()));
    const q = await createQueue(testDatabaseUrl(), { role: 'worker', pollingIntervalSeconds: 0.5, publishConcurrency: 5 });
    queues.push(q);
    const linkedInPost = randomUUID();
    const blueskyPost = randomUUID();
    const finished = new Map<string, number>();
    let release: () => void = () => undefined;
    const hung = new Promise<void>((resolve) => (release = resolve));
    await q.startPublishWorker(async ({ postId }) => {
      if (postId === linkedInPost) await hung;
      finished.set(postId, Date.now());
    });
    // The same person, two social accounts, both due now: the LinkedIn send hangs.
    await q.schedulePublish(linkedInPost, 'linkedin-social-account', new Date());
    await q.schedulePublish(blueskyPost, 'bluesky-social-account', new Date());
    await waitFor(async () => (finished.has(blueskyPost) ? true : undefined), 15_000);
    expect(finished.has(linkedInPost)).toBe(false);
    release();
    await waitFor(async () => (finished.has(linkedInPost) ? true : undefined), 15_000);
  }, 40_000);

  it('runs a job again when its run failed, so a lost run does not leave the post waiting', async () => {
    // pg-boss fails a run that throws, and a run whose heartbeat lapsed, through the same path.
    await Promise.all(queues.splice(0).map((q) => q.stop())); // the first test's workers would take the job
    const q = await createQueue(testDatabaseUrl(), { role: 'worker', pollingIntervalSeconds: 0.5, publishConcurrency: 1 });
    queues.push(q);
    const postId = randomUUID();
    const runs: number[] = [];
    await q.startPublishWorker(async (data) => {
      if (data.postId !== postId) return;
      runs.push(Date.now());
      if (runs.length === 1) throw new Error('the first run is lost');
    });
    await q.schedulePublish(postId, 'retry-account', new Date());

    await waitFor(async () => (runs.length >= 2 ? true : undefined), 30_000);
    expect(runs).toHaveLength(2);
  }, 40_000);
});
