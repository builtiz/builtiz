import { jobRuns, posts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordRun, startHeartbeat } from '../src/job-runs.js';
import { freshDb, seedPost, testApp, testDatabaseUrl, waitFor } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let app: INestApplication;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  // With the proxy secret on, as on the hosted copy: the status check must stay reachable.
  app = (await testApp(handle, queue, { proxySecrets: ['s'.repeat(40)] })).app;
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts} cascade`);
  await handle.db.execute(sql`delete from ${jobRuns}`);
});

/** Records a run that happened `secondsAgo`, first seen `firstSecondsAgo`. */
async function ran(name: string, secondsAgo: number, firstSecondsAgo = secondsAgo) {
  await handle.pool.query(
    `insert into job_runs (name, period_seconds, last_run_at, first_run_at)
     values ($1, 30, now() - make_interval(secs => $2), now() - make_interval(secs => $3))`,
    [name, secondsAgo, firstSecondsAgo],
  );
}

async function post(dueSecondsAgo: number, status = 'scheduled', notBeforeSecondsAhead?: number) {
  const { id } = await seedPost(handle, { text: 'status test', publishAt: new Date() });
  await handle.pool.query(
    `update posts set status = $1, publish_at = now() - make_interval(secs => $2),
       not_before = case when $3::int is null then null else now() + make_interval(secs => $3::int) end
     where id = $4`,
    [status, dueSecondsAgo, notBeforeSecondsAhead ?? null, id],
  );
}

const status = () => request(app.getHttpServer()).get('/api/status');

describe('GET /api/status', () => {
  it('is healthy when the posting service and the clean-up check ran lately and nothing is late', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await post(20);
    await post(5, 'publishing');
    await post(90, 'unconfirmed');
    const response = await status().expect(200);
    expect(response.body).toMatchObject({
      status: 'ok',
      problems: [],
      posts: { postingNow: 1, checking: 1 },
    });
    expect(response.body.postingService.lastReportedSecondsAgo).toBeGreaterThanOrEqual(10);
    expect(response.body.posts.oldestWaitingSecondsLate).toBeGreaterThanOrEqual(20);
  });

  it('counts the posts past their time that wait for a later try, which the oldest-waiting number leaves out', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await post(3_600, 'scheduled', 900);
    await post(7_200, 'scheduled', 2_700);
    await post(60, 'scheduled', 900);
    const response = await status().expect(200);
    expect(response.body).toMatchObject({ status: 'ok', posts: { waitingForALaterTry: 2, oldestWaitingSecondsLate: 0 } });
  });

  it('fails when the posting service has never reported', async () => {
    const response = await status().expect(503);
    expect(response.body.status).toBe('failing');
    expect(response.body.problems.join(' ')).toMatch(/never reported/);
  });

  it('fails when the posting service last reported over 2 minutes ago', async () => {
    await ran('worker', 130, 3_600);
    await ran('sweep', 100);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/Posts are not being posted/);
  });

  it('fails when a post has waited over 10 minutes past its time', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 100);
    await post(11 * 60);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/late/);
  });

  it('does not count a post that is waiting out its back-off', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 100);
    await post(11 * 60, 'scheduled', 120);
    await status().expect(200);
  });

  it('fails when the clean-up check has not run for over 10 minutes', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 11 * 60);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/clean-up/);
  });

  it('gives the clean-up check 10 minutes to run for the first time, then fails', async () => {
    await ran('worker', 5, 60);
    await status().expect(200);
    await handle.db.execute(sql`delete from ${jobRuns}`);
    await ran('worker', 5, 11 * 60);
    await status().expect(503);
  });
});

describe('recording runs', () => {
  it('keeps the first time a job ran and moves the last', async () => {
    await ran('worker', 500, 500);
    await recordRun(handle.db, 'worker', 30);
    const { rows } = await handle.pool.query(
      `select extract(epoch from now() - last_run_at)::float8 as last, extract(epoch from now() - first_run_at)::float8 as first
       from job_runs where name = 'worker'`,
    );
    expect(rows[0].last).toBeLessThan(5);
    expect(rows[0].first).toBeGreaterThan(400);
  });

  it('beats at once and then on every interval, and stops when asked', async () => {
    const stop = startHeartbeat(handle.db, 50);
    try {
      await waitFor(async () => {
        const { rows } = await handle.pool.query(`select 1 from job_runs where name = 'worker'`);
        return rows.length ? true : undefined;
      }, 2_000, 20);
      const first = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const later = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
      expect(later.rows[0].last_run_at.getTime()).toBeGreaterThan(first.rows[0].last_run_at.getTime());
    } finally {
      // Waits for a beat already on its way, so nothing is written after this.
      await stop();
    }
    const stopped = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
    expect(after.rows[0].last_run_at.getTime()).toBe(stopped.rows[0].last_run_at.getTime());
  });

  it('waits, when stopped, for a beat already on its way, and starts none after', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    let written = false;
    // The first beat's write is held until after stop is called: the race, made to happen.
    const record = async (db: typeof handle.db) => {
      calls += 1;
      if (calls === 1) await held;
      await recordRun(db, 'worker', 30);
      written = true;
    };
    const stop = startHeartbeat(handle.db, 20, record);
    const stopping = stop();
    let settled = false;
    void stopping.then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toBe(false);
    expect(written).toBe(false);
    release();
    await stopping;
    expect(written).toBe(true);
    expect(calls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(1);
  });
});
