import { posts, publishAttempts, type DbHandle } from '@builtiz/db';
import { CHECK_QUEUE, createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { claimPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { ALREADY_THERE } from '../src/networks/network-router.js';
import { freshDb, queuedJobs, seedPost, testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
let queue: Queue;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});

afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

const deps = (): PublisherDeps => ({ db: handle.db, network: new FakeNetwork(), queue });

async function newPost(publishAt = new Date(Date.now() - 1_000)): Promise<string> {
  return (await seedPost(handle, { text: 'sweep me', publishAt })).id;
}

async function claimed(): Promise<{ id: string; attemptId: string }> {
  const id = await newPost();
  const c = await claimPost(deps(), id);
  if (typeof c === 'string') throw new Error(c);
  return { id, attemptId: c.attemptId };
}

const ago = (minutes: number) => `now() - interval '${minutes} minutes'`;

async function status(id: string): Promise<string> {
  const [r] = await handle.db.select().from(posts).where(eq(posts.id, id));
  return r!.status;
}

describe('the sweeper', () => {
  it('takes back a claim that never armed after 10 minutes, and queues a fresh job', async () => {
    const { id, attemptId } = await claimed();
    await handle.pool.query(`update publish_attempts set claimed_at = ${ago(11)} where id = $1`, [attemptId]);
    const result = await sweep(deps());
    expect(result.released).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toBe('scheduled');
    const [a] = await handle.db.select().from(publishAttempts).where(eq(publishAttempts.id, attemptId));
    expect(a!.phase).toBe('abandoned');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('leaves a fresh claim alone', async () => {
    const { id } = await claimed();
    await sweep(deps());
    expect(await status(id)).toBe('publishing');
  });

  it('marks a send with no outcome after 10 minutes unconfirmed, and queues a check', async () => {
    const { id, attemptId } = await claimed();
    await handle.pool.query(
      `update publish_attempts set phase = 'sending', armed_at = ${ago(11)}, claimed_at = ${ago(11)} where id = $1`,
      [attemptId],
    );
    const result = await sweep(deps());
    expect(result.unconfirmed).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toBe('unconfirmed');
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
  });

  it('a send the network answered "already there" before the worker stopped goes to the person, with no check', async () => {
    const { id, attemptId } = await claimed();
    await handle.pool.query(
      `update publish_attempts set phase = 'sending', armed_at = ${ago(11)}, claimed_at = ${ago(11)}, error = $2 where id = $1`,
      [attemptId, ALREADY_THERE],
    );
    await sweep(deps());
    const { rows } = await handle.pool.query(`select status, problem from posts where id = $1`, [id]);
    expect(rows[0]).toEqual({ status: 'unconfirmed', problem: 'unclear' });
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(0);
  });

  it('queues a fresh job for a scheduled post more than 10 minutes late, then not again for 10 minutes', async () => {
    const id = await newPost(new Date(Date.now() - 11 * 60_000));
    await sweep(deps());
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
    await sweep(deps());
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('leaves a scheduled post that is only a little late to its own job', async () => {
    const id = await newPost(new Date(Date.now() - 60_000));
    await sweep(deps());
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
  });

  it('queues a released post and a late one in its social account’s lane', async () => {
    const onAccount = async (id: string) => {
      const [{ account_id: accountId }] = (await handle.pool.query(`select account_id from posts where id = $1`, [id])).rows;
      const [{ id: social }] = (
        await handle.pool.query(
          `insert into social_accounts (account_id, network, network_account_id, handle) values ($1, 'bluesky', $2, 'lane.test') returning id`,
          [accountId, `did:plc:${id}`],
        )
      ).rows;
      await handle.pool.query(`update posts set social_account_id = $2, network = 'bluesky' where id = $1`, [id, social]);
      return social as string;
    };
    const { id: released, attemptId } = await claimed();
    const releasedLane = await onAccount(released);
    await handle.pool.query(`update publish_attempts set claimed_at = ${ago(11)} where id = $1`, [attemptId]);
    const late = await newPost(new Date(Date.now() - 11 * 60_000));
    const lateLane = await onAccount(late);
    await sweep(deps());
    expect((await queuedJobs(handle, PUBLISH_QUEUE, released)).map((job) => job.lane)).toEqual([releasedLane]);
    expect((await queuedJobs(handle, PUBLISH_QUEUE, late)).map((job) => job.lane)).toEqual([lateLane]);
  });

  it('queues a check for an unconfirmed post that has none recently', async () => {
    const id = await newPost();
    await handle.pool.query(`update posts set status = 'unconfirmed' where id = $1`, [id]);
    await sweep(deps());
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
    await sweep(deps());
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
  });

  it('never queues a check for a post that waits for the person to look: on X each read is paid', async () => {
    const id = await newPost();
    await handle.pool.query(`update posts set status = 'unconfirmed', problem = 'unclear' where id = $1`, [id]);
    await sweep(deps());
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(0);
  });
});
