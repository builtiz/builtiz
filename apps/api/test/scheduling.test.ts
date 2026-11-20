import { randomUUID } from 'node:crypto';
import { posts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.module.js';
import { FakeNetwork } from '../src/fake-network.js';
import { publishPost } from '../src/publisher.js';
import { freshDb, testDatabaseUrl, waitFor } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let app: INestApplication;
const network = new FakeNetwork();

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'worker', pollingIntervalSeconds: 0.5 });
  await queue.startPublishWorker(async ({ postId }, signal) => {
    await publishPost({ db: handle.db, network, queue }, postId, signal);
  });
  app = await createApp({ db: handle.db, queue });
  await app.init();
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

describe('HTTP', () => {
  it('answers the health checks', async () => {
    await request(app.getHttpServer()).get('/api/healthz').expect(200, { status: 'ok' });
    await request(app.getHttpServer()).get('/api/readyz').expect(200, { status: 'ok' });
  });

  it('does not say which server framework it runs', async () => {
    const response = await request(app.getHttpServer()).get('/api/healthz').expect(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects a post without text', async () => {
    await request(app.getHttpServer())
      .post('/api/posts')
      .send({ publishAt: new Date().toISOString() })
      .expect(400);
  });
});

describe('saving a post and queueing its job', () => {
  it('leaves no post behind when its job cannot be queued', async () => {
    // A queue that fails on send stands in for the process dying, or the
    // queue being unreachable, between saving the post and queueing its job.
    const failingQueue: Queue = {
      ...queue,
      schedulePublish: async () => {
        throw new Error('queue unavailable');
      },
    };
    const failingApp = await createApp({ db: handle.db, queue: failingQueue });
    await failingApp.init();
    try {
      const text = `must not be orphaned ${randomUUID()}`;
      await request(failingApp.getHttpServer())
        .post('/api/posts')
        .send({ text, publishAt: new Date(Date.now() + 60_000).toISOString() })
        .expect(500);

      const rows = await handle.db.select().from(posts).where(eq(posts.text, text));
      expect(rows).toHaveLength(0);
    } finally {
      await failingApp.close();
    }
  });
});

describe('scheduled publishing through the queue', () => {
  it('publishes a scheduled post on time, once, even when its job is sent twice', async () => {
    const publishAt = new Date(Date.now() + 3_000);
    const created = await request(app.getHttpServer())
      .post('/api/posts')
      .send({ text: 'first scheduled post', publishAt: publishAt.toISOString() })
      .expect(201);
    const id: string = created.body.id;

    // A duplicate delivery of the same job must not post twice.
    await queue.schedulePublish(id, 'local', publishAt);

    const row = await waitFor(async () => {
      const [r] = await handle.db.select().from(posts).where(eq(posts.id, id));
      return r?.status === 'posted' ? r : undefined;
    }, 20_000);

    const lateMs = row.postedAt!.getTime() - publishAt.getTime();
    console.log(`[test] posted ${lateMs} ms after its scheduled time`);
    expect(lateMs).toBeGreaterThanOrEqual(0);
    expect(lateMs).toBeLessThan(5_000);

    // Give the duplicate job time to run, then check nothing was posted twice.
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(network.published.filter((p) => p.postId === id)).toHaveLength(1);

    const fetched = await request(app.getHttpServer()).get(`/api/posts/${id}`).expect(200);
    expect(fetched.body.status).toBe('posted');
  });
});
