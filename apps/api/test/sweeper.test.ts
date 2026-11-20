import { posts, publishAttempts, type DbHandle } from '@builtiz/db';
import { CHECK_QUEUE, createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { claimPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { freshDb, queuedJobs, testDatabaseUrl } from './helpers.js';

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
  const [post] = await handle.db.insert(posts).values({ text: 'sweep me', publishAt, accountId: 'acct-s' }).returning();
  return post!.id;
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

  it('queues a check for an unconfirmed post that has none recently', async () => {
    const id = await newPost();
    await handle.pool.query(`update posts set status = 'unconfirmed' where id = $1`, [id]);
    await sweep(deps());
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
    await sweep(deps());
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
  });
});
