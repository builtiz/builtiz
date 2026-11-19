import { posts, type DbHandle } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { publishPost, type NetworkAdapter } from '../src/publisher.js';
import { freshDb } from './helpers.js';

let handle: DbHandle;

beforeAll(async () => {
  handle = await freshDb();
});

afterAll(async () => {
  await handle.pool.end();
});

async function newPost(): Promise<string> {
  const [post] = await handle.db
    .insert(posts)
    .values({ text: 'hello', publishAt: new Date() })
    .returning();
  return post!.id;
}

describe('publishPost', () => {
  it('publishes once even when ten deliveries race for the same post', async () => {
    const id = await newPost();
    const network = new FakeNetwork();

    const results = await Promise.all(Array.from({ length: 10 }, () => publishPost(handle.db, network, id)));

    expect(results.filter((r) => r === 'posted')).toHaveLength(1);
    expect(results.filter((r) => r === 'skipped')).toHaveLength(9);
    expect(network.published.map((p) => p.postId)).toEqual([id]);
    const [row] = await handle.db.select().from(posts).where(eq(posts.id, id));
    expect(row?.status).toBe('posted');
    expect(row?.postedAt).toBeInstanceOf(Date);
    expect(row?.attempts).toBe(1);
  });

  it('skips a post that was already posted', async () => {
    const id = await newPost();
    const network = new FakeNetwork();
    expect(await publishPost(handle.db, network, id)).toBe('posted');
    expect(await publishPost(handle.db, network, id)).toBe('skipped');
    expect(network.published).toHaveLength(1);
  });

  it('marks the post failed, and does not retry the network, when the network throws', async () => {
    const id = await newPost();
    let calls = 0;
    const broken: NetworkAdapter = {
      name: 'broken',
      async publish() {
        calls += 1;
        throw new Error('network down');
      },
    };
    expect(await publishPost(handle.db, broken, id)).toBe('failed');
    expect(await publishPost(handle.db, broken, id)).toBe('skipped');
    expect(calls).toBe(1);
    const [row] = await handle.db.select().from(posts).where(eq(posts.id, id));
    expect(row?.status).toBe('failed');
    expect(row?.lastError).toBe('network down');
  });
});
