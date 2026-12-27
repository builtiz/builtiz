import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb, jobRuns, type DbHandle } from '@builtiz/db';
import { STOP_TIMEOUT_MS } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { billingModesSeen, hostedSignupsHavePlan, markBillingMode, startWorkerBillingReports } from '../src/billing/billing-agree.js';
import { readPaused } from '../src/startup.js';
import { SWEEP_EXPIRE_SECONDS } from '@builtiz/queue';
import { runSweepSteps, SWEEP_STEPS_JOB, SWEEP_STEPS_SECONDS } from '../src/sweep-steps.js';
import { freshDb, testDatabaseUrl, waitFor } from './helpers.js';

let handle: DbHandle;

beforeAll(async () => {
  handle = await freshDb();
});
afterAll(async () => {
  await handle.pool.end();
});
beforeEach(async () => {
  await handle.db.execute(sql`delete from ${jobRuns}`);
});

const names = async () => (await handle.db.select({ name: jobRuns.name }).from(jobRuns)).map((row) => row.name).sort();

describe('PUBLISHING_PAUSED', () => {
  it('pauses on "on" and on "true", however it is typed', () => {
    for (const value of ['on', 'true', 'ON', 'True', ' on ']) expect(readPaused(value)).toBe(true);
  });

  it('does not pause when unset, empty, "off" or "false"', () => {
    for (const value of [undefined, '', '  ', 'off', 'false', 'OFF']) expect(readPaused(value)).toBe(false);
  });

  it('refuses any other value, so a slip never leaves the worker posting during a restore', () => {
    for (const value of ['yes', '1', 'paused', 'tru', 'on;', 'enabled']) expect(() => readPaused(value)).toThrow(/PUBLISHING_PAUSED must be on or off/);
  });
});

describe('the steps after the sweep for stuck posts', () => {
  it('runs every step after one that throws, reports that one, and does not record the steps as run', async () => {
    const ran: string[] = [];
    const reported: Array<[string, unknown]> = [];
    const broken = new Error('one row could not be forgotten');
    const failed = await runSweepSteps(
      handle.db,
      [
        { name: 'first', run: async () => void ran.push('first') },
        { name: 'second', run: async () => Promise.reject(broken) },
        { name: 'third', run: async () => void ran.push('third') },
      ],
      (step, error) => void reported.push([step.name, error]),
    );
    expect(ran).toEqual(['first', 'third']);
    expect(reported).toEqual([['second', broken]]);
    expect(failed).toEqual({ failed: ['second'], notStarted: [] });
    expect(await names()).toEqual([]);
  });

  it("keeps a failed step's private detail out of logs and still reports it", async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example/app?post=private-words';
    const broken = new Error(privateDetail);
    const reported: unknown[] = [];
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      expect(await runSweepSteps(
        handle.db,
        [{ name: 'media cleanup', run: async () => Promise.reject(broken) }],
        (_step, failure) => void reported.push(failure),
      )).toEqual({ failed: ['media cleanup'], notStarted: [] });
    } finally {
      error.mockRestore();
    }
    expect(reported).toEqual([broken]);
    expect(lines).toEqual(['[worker] sweep step "media cleanup" failed; it will try again later']);
    expect(lines.join('\n')).not.toContain(privateDetail);
  });

  it('records the steps as run only when each of them finished', async () => {
    expect(await runSweepSteps(handle.db, [{ name: 'first', run: async () => undefined }], () => undefined)).toEqual({ failed: [], notStarted: [] });
    expect(await names()).toEqual([SWEEP_STEPS_JOB]);
  });

  it('starts no further step once the sweep\'s time is up, so a slow sweep ends before the queue gives up on it; the steps are then not recorded as run', async () => {
    let clock = 0;
    const ran: string[] = [];
    const outcome = await runSweepSteps(
      handle.db,
      [
        { name: 'quick', run: async () => void ran.push('quick') },
        { name: 'slow', run: async () => void ((clock += 250_000), ran.push('slow')) },
        { name: 'after', run: async () => void ran.push('after') },
        { name: 'last', run: async () => void ran.push('last') },
      ],
      () => undefined,
      { until: 200_000, now: () => clock },
    );
    expect(ran).toEqual(['quick', 'slow']);
    expect(outcome).toEqual({ failed: [], notStarted: ['after', 'last'] });
    expect(await names()).toEqual([]);
  });

  it('the time a sweep gives its steps ends before the queue\'s ceiling for one sweep', () => {
    expect(SWEEP_STEPS_SECONDS).toBeLessThan(SWEEP_EXPIRE_SECONDS);
  });
});

describe('BILLING on the API and on the worker', () => {
  it('each says its own setting, and the newest word of each is what is seen', async () => {
    await markBillingMode(handle.db, 'api', 'sandbox');
    expect(await billingModesSeen(handle.db)).toEqual({ api: 'sandbox' });
    await markBillingMode(handle.db, 'worker', 'off');
    expect(await billingModesSeen(handle.db)).toEqual({ api: 'sandbox', worker: 'off' });
    // General status still sees the latest mode. Both reports survive for the stricter checks.
    await markBillingMode(handle.db, 'worker', 'sandbox');
    expect(await billingModesSeen(handle.db)).toEqual({ api: 'sandbox', worker: 'sandbox' });
    expect(await names()).toEqual(['billing-mode:api:sandbox', 'billing-mode:worker-v2:off', 'billing-mode:worker-v2:sandbox', 'billing-mode:worker:unverified']);
  });

  it('requires the first worker write to succeed and refuses signup when the database cannot answer', async () => {
    const unavailable = createDb(testDatabaseUrl(), 1);
    await unavailable.pool.end();
    await expect(startWorkerBillingReports(unavailable.db, 'free')).rejects.toThrow();
    expect(await hostedSignupsHavePlan(unavailable.db, 'https://app.builtiz.com', 'free')).toBe(false);
  });

  it('accepts matching replicas, but rejects an extra field or another fresh plan policy', async () => {
    const ready = () => hostedSignupsHavePlan(handle.db, 'https://app.builtiz.com', 'live');
    await Promise.all([markBillingMode(handle.db, 'worker', 'live'), markBillingMode(handle.db, 'worker', 'live')]);
    expect(await ready()).toBe(true);
    await handle.pool.query("update job_runs set name = 'billing-mode:worker-v2:live:extra' where name = 'billing-mode:worker-v2:live'");
    expect(await ready()).toBe(false);
    await handle.pool.query("update job_runs set name = 'billing-mode:worker-v2:live' where name = 'billing-mode:worker-v2:live:extra'");
    await markBillingMode(handle.db, 'worker', 'sandbox');
    await markBillingMode(handle.db, 'worker', 'live');
    expect(await ready()).toBe(false);
  });

  it('keeps concurrent worker modes through retries, with only one row per mode', async () => {
    await Promise.all((['free', 'off', 'free', 'off'] as const).map((mode) => markBillingMode(handle.db, 'worker', mode)));
    await markBillingMode(handle.db, 'worker', 'free');
    expect(await names()).toEqual(['billing-mode:worker-v2:free', 'billing-mode:worker-v2:off', 'billing-mode:worker:unverified']);
    expect(await hostedSignupsHavePlan(handle.db, 'https://app.builtiz.com', 'free')).toBe(false);
  });

  it('renews a conflicting replica even when only the other worker gets sweeps', async () => {
    const stop = await startWorkerBillingReports(handle.db, 'off', 25);
    try {
      expect(await names()).toEqual(['billing-mode:worker-v2:off', 'billing-mode:worker:unverified']);
      await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
      await waitFor(async () => (await billingModesSeen(handle.db, 10)).worker === 'off' ? true : undefined, 2_000, 10);
      await markBillingMode(handle.db, 'worker', 'free');
      expect(await hostedSignupsHavePlan(handle.db, 'https://app.builtiz.com', 'free')).toBe(false);
    } finally {
      await stop();
    }
  });

  it('a word not said again for 2 hours is not counted: that service may be gone or changed', async () => {
    await markBillingMode(handle.db, 'api', 'sandbox');
    await markBillingMode(handle.db, 'worker', 'off');
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '121 minutes' where name like 'billing-mode:worker-v2:%'`);
    expect(await billingModesSeen(handle.db)).toEqual({ api: 'sandbox' });
  });
});

describe('render.yaml', () => {
  it('gives every worker longer to stop than the queue waits for a job in flight', () => {
    const blueprint = readFileSync(fileURLToPath(new URL('../../../render.yaml', import.meta.url)), 'utf8');
    const workers = blueprint.split(/\n {2}- type: /).filter((service) => service.startsWith('worker'));
    expect(workers.length).toBeGreaterThanOrEqual(2);
    for (const worker of workers) {
      const seconds = Number(/maxShutdownDelaySeconds: (\d+)/.exec(worker)?.[1]);
      // The queue's own wait, and a few seconds to close the database after it.
      expect(seconds, worker.split('\n')[1]).toBeGreaterThanOrEqual(STOP_TIMEOUT_MS / 1000 + 5);
    }
  });
});
