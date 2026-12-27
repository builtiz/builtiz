import { posts, publishAttempts, type DbHandle } from '@builtiz/db';
import { CHECK_QUEUE, createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { checkPost, claimPost, publishPost, sendClaimed, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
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

function deps(network: FakeNetwork, paused = false): PublisherDeps {
  return { db: handle.db, network, queue, paused: () => paused };
}

async function newPost(publishAt = new Date(Date.now() - 1_000)): Promise<string> {
  return (await seedPost(handle, { text: 'hello', publishAt })).id;
}

async function row(id: string) {
  const [r] = await handle.db.select().from(posts).where(eq(posts.id, id));
  return r!;
}

async function attempts(id: string) {
  return handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id));
}

describe('the claim', () => {
  it('records the post and attempt without logging private delivery identifiers', async () => {
    const id = await newPost();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await publishPost(deps(new FakeNetwork()), id)).toBe('posted');
      const [attempt] = await attempts(id);
      expect(log).toHaveBeenCalledWith('[publish] posted after sending; private details omitted');
      const lines = JSON.stringify(log.mock.calls);
      expect(lines).not.toContain(id);
      expect(lines).not.toContain(attempt!.id);
      expect(lines).not.toContain(`fake-${id}`);
    } finally {
      log.mockRestore();
    }
  });

  it('lets one of ten racing deliveries post, once', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    const results = await Promise.all(Array.from({ length: 10 }, () => publishPost(deps(network), id)));
    expect(results.filter((r) => r === 'posted')).toHaveLength(1);
    expect(results.filter((r) => r === 'skipped')).toHaveLength(9);
    expect(network.calls).toBe(1);
    const r = await row(id);
    expect(r.status).toBe('posted');
    expect(r.externalId).toBe(`fake-${id}`);
    const a = await attempts(id);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ phase: 'done', outcome: 'posted' });
  });

  it('skips a post that was already posted', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    expect(await publishPost(deps(network), id)).toBe('posted');
    expect(await publishPost(deps(network), id)).toBe('skipped');
    expect(network.calls).toBe(1);
  });

  it('does not claim a post before its time, by the database clock', async () => {
    const id = await newPost(new Date(Date.now() + 60_000));
    expect(await publishPost(deps(new FakeNetwork()), id)).toBe('skipped');
    expect((await row(id)).status).toBe('scheduled');
  });

  it('claims nothing while publishing is paused', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    expect(await publishPost(deps(network, true), id)).toBe('paused');
    expect(network.calls).toBe(0);
    expect((await row(id)).status).toBe('scheduled');
    expect(await attempts(id)).toHaveLength(0);
  });
});

describe('destination order', () => {
  async function pair() {
    const second = await seedPost(handle, { text: 'second', publishAt: new Date(Date.now() - 1000) });
    const first = await seedPost(handle, { accountId: second.accountId, text: 'first', publishAt: new Date(second.publishAt.getTime() - 100) });
    return { first, second };
  }

  it('defers the earlier-created job behind the earlier due post, without consuming an attempt', async () => {
    const { first, second } = await pair();
    const network = new FakeNetwork();
    expect(await publishPost(deps(network), second.id)).toBe('skipped');
    expect(await row(second.id)).toMatchObject({ status: 'scheduled', notBefore: null, attempts: 0, publishAt: second.publishAt });
    expect(await attempts(second.id)).toHaveLength(0);
    expect(await queuedJobs(handle, PUBLISH_QUEUE, second.id)).toMatchObject([{ lane: second.accountId, state: 'created' }]);
    expect(await publishPost(deps(network), first.id)).toBe('posted');
    expect(await publishPost(deps(network), second.id)).toBe('posted');
    expect(network.published.map((p) => p.postId)).toEqual([first.id, second.id]);
  });

  it('breaks equal times by id across racing claims, even while the winner prepares', async () => {
    const { first, second } = await pair();
    await handle.db.update(posts).set({ publishAt: second.publishAt }).where(eq(posts.id, first.id));
    const [winner, next] = [first.id, second.id].sort() as [string, string];
    const network = new FakeNetwork();
    const [later, earlier] = await Promise.all([claimPost(deps(network), next), claimPost(deps(network), winner)]);
    expect(later).toBe('skipped');
    if (typeof earlier === 'string') throw new Error('First post was not claimed');
    expect(await publishPost(deps(network), next)).toBe('skipped');
    expect(await sendClaimed(deps(network), earlier)).toBe('posted');
    expect(await publishPost(deps(network), next)).toBe('posted');
    expect(network.published.map((p) => p.postId)).toEqual([winner, next]);
  });

  it('keeps a lost reply in front until read-back, even after a failed check', async () => {
    const { first, second } = await pair();
    const network = new FakeNetwork().next('lost_reply').failReads(1);
    expect(await publishPost(deps(network), first.id)).toBe('unconfirmed');
    await expect(checkPost(deps(network), first.id)).rejects.toThrow(/read failed/);
    expect(await publishPost(deps(network), second.id)).toBe('skipped');
    expect(await attempts(second.id)).toHaveLength(0);
    expect(await queuedJobs(handle, PUBLISH_QUEUE, second.id)).toHaveLength(1);
    expect(await checkPost(deps(network), first.id)).toBe('posted');
    expect(await publishPost(deps(network), second.id)).toBe('posted');
    expect(network.published.map((p) => p.postId)).toEqual([first.id, second.id]);
    expect(await attempts(first.id)).toHaveLength(1);
  });

  it('allows progress during a proven not-sent backoff', async () => {
    const { first, second } = await pair();
    const network = new FakeNetwork().next('not_sent');
    expect(await publishPost(deps(network), first.id)).toBe('not_sent');
    expect(await publishPost(deps(network), second.id)).toBe('posted');
    expect(network.calls).toBe(2);
  });

  it('respects the existing late-success window after an absent read', async () => {
    const { first, second } = await pair();
    const network = new FakeNetwork().next('unknown_unsent');
    expect(await publishPost(deps(network), first.id)).toBe('unconfirmed');
    expect(await checkPost(deps(network), first.id)).toBe('failed');
    expect(await publishPost(deps(network), second.id)).toBe('skipped');
    await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first.id]);
    expect(await publishPost(deps(network), second.id)).toBe('posted');
    expect(network.records(first.id)).toBe(0);
  });

  it('fails the job if the replacement cannot be durably queued, leaving both posts untouched', async () => {
    const { first, second } = await pair();
    const network = new FakeNetwork();
    const broken = { ...deps(network), queue: { ...queue, schedulePublish: async () => null } };
    await expect(publishPost(broken, second.id)).rejects.toThrow(/defer/i);
    expect(await attempts(second.id)).toHaveLength(0);
    expect((await row(first.id)).status).toBe('scheduled');
    expect(network.calls).toBe(0);
  });
});

describe('outcomes', () => {
  it('puts a post that was provably not sent back to scheduled, with a back-off and a fresh job', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('not_sent');
    const before = Date.now();
    expect(await publishPost(deps(network), id)).toBe('not_sent');
    const r = await row(id);
    expect(r.status).toBe('scheduled');
    // First back-off: 1 minute.
    expect(r.notBefore!.getTime()).toBeGreaterThanOrEqual(before + 55_000);
    expect(r.notBefore!.getTime()).toBeLessThanOrEqual(Date.now() + 65_000);
    expect((await attempts(id))[0]).toMatchObject({ phase: 'done', outcome: 'not_sent' });
    const jobs = await queuedJobs(handle, PUBLISH_QUEUE, id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.startAfter.getTime()).toBe(r.notBefore!.getTime());
    // Not claimable before its not-before time.
    expect(await publishPost(deps(network), id)).toBe('skipped');
  });

  it('marks a definite refusal failed and never calls the network again', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('rejected');
    expect(await publishPost(deps(network), id)).toBe('failed');
    expect(await publishPost(deps(network), id)).toBe('skipped');
    expect(network.calls).toBe(1);
    const r = await row(id);
    expect(r.status).toBe('failed');
    expect(r.lastError).toMatch(/400/);
    expect((await attempts(id))[0]).toMatchObject({ phase: 'done', outcome: 'rejected' });
  });

  it('marks an unclear send unconfirmed and queues a check, never a second send', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    expect(await publishPost(deps(network), id)).toBe('unconfirmed');
    expect(await publishPost(deps(network), id)).toBe('skipped');
    expect(network.calls).toBe(1);
    expect((await row(id)).status).toBe('unconfirmed');
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
  });
});

describe('the check', () => {
  it('finds a post whose reply was lost, and marks it posted', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    await publishPost(deps(network), id);
    expect(await checkPost(deps(network), id)).toBe('posted');
    expect((await row(id)).status).toBe('posted');
    expect(network.records(id)).toBe(1);
  });

  it('marks failed a post the network never got', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('unknown_unsent');
    expect(await publishPost(deps(network), id)).toBe('unconfirmed');
    expect(await checkPost(deps(network), id)).toBe('failed');
    expect((await row(id)).status).toBe('failed');
    expect(network.records(id)).toBe(0);
  });

  it('throws on a read error, so the queue retries it, and leaves the post unconfirmed', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    await publishPost(deps(network), id);
    network.failReads(1);
    await expect(checkPost(deps(network), id)).rejects.toThrow(/read failed/);
    expect((await row(id)).status).toBe('unconfirmed');
    expect(await checkPost(deps(network), id)).toBe('posted');
  });

  it('leaves an unconfirmed post untouched when its check expires during the network read', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    await publishPost(deps(network), id);
    const expired = new AbortController();
    network.findPost = async () => {
      expired.abort();
      return 'absent';
    };

    await expect(checkPost(deps(network), id, { signal: expired.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect((await row(id)).status).toBe('unconfirmed');
  });

  it('lets a confirmed success override a failed status set by an earlier check', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    await publishPost(deps(network), id);
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, id));
    expect(await checkPost(deps(network), id, { includeFailed: true })).toBe('posted');
    expect((await row(id)).status).toBe('posted');
  });

  it('never fails a post handed to the person while its read was under way', async () => {
    const id = await newPost();
    const network = new FakeNetwork().next('lost_reply');
    await publishPost(deps(network), id);
    // Another check reads "cannot say" and hands the post to the person while this one is still reading "absent".
    network.findPost = async () => {
      await handle.db.update(posts).set({ problem: 'unclear' }).where(eq(posts.id, id));
      return 'absent';
    };
    expect(await checkPost(deps(network), id)).toBe('skipped');
    expect(await row(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });
});

describe('a claim the sweeper took back', () => {
  it('cannot arm, so it never sends', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    const claimed = await claimPost(deps(network), id);
    if (typeof claimed === 'string') throw new Error(`expected a claim, got ${claimed}`);
    // The worker stalled for 11 minutes before arming; the sweeper took the post back.
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '11 minutes' where id = $1`, [claimed.attemptId]);
    await sweep(deps(network));
    expect((await row(id)).status).toBe('scheduled');
    expect(await sendClaimed(deps(network), claimed)).toBe('abandoned');
    expect(network.calls).toBe(0);
    expect((await attempts(id))[0]).toMatchObject({ phase: 'abandoned' });
  });
});

describe('a try that fails before sending', () => {
  it('leaves the post alone when the sweeper took the try back and another run claimed the post', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The first run's prepare hangs, then fails.
    const slow: PublisherDeps = {
      ...deps(network),
      network: {
        name: 'slow',
        prepare: async () => {
          await held;
          throw new SendError('not_sent', 'prepare failed late');
        },
        publish: (post) => network.publish(post),
      },
    };
    const first = publishPost(slow, id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Meanwhile the sweeper takes the try back, and a second run claims the post and is sending it.
    await handle.db.update(publishAttempts).set({ phase: 'abandoned' }).where(eq(publishAttempts.postId, id));
    await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, id));
    const second = await claimPost(deps(network), id);
    expect(typeof second).toBe('object');
    release();
    // The late failure of the first run changes nothing: the post is still the second run's.
    expect(await first).toBe('abandoned');
    expect((await row(id)).status).toBe('publishing');
    expect(await sendClaimed(deps(network), second as Exclude<typeof second, string>)).toBe('posted');
    expect(network.records(id)).toBe(1);
  });

  it('records a failure before sending as nothing sent, and never logs its private details', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    const marker = 'https://provider.example.test/failure?token=private';
    const failing: PublisherDeps = {
      ...deps(network),
      network: { name: 'failing', prepare: async () => Promise.reject(new Error(marker)), publish: (post) => network.publish(post) },
    };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await publishPost(failing, id)).toBe('not_sent');
      expect(network.calls).toBe(0);
      const [attempt] = await attempts(id);
      expect(attempt).toMatchObject({ phase: 'done', outcome: 'not_sent', armedAt: null });
      expect((await row(id)).status).toBe('scheduled');
      expect(log).toHaveBeenCalledWith('[publish] not_sent before sending; private details omitted');
      const lines = JSON.stringify(log.mock.calls);
      expect(lines).not.toContain(id);
      expect(lines).not.toContain(attempt!.id);
      expect(lines).not.toContain(marker);
    } finally {
      log.mockRestore();
    }
  });
});
