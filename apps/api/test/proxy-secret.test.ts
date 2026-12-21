import { randomUUID } from 'node:crypto';
import { drafts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROXY_SECRET_HEADER, parseProxySecrets } from '../src/proxy-secret.js';
import { freshDb, testApp, testDatabaseUrl, type TestPerson } from './helpers.js';

const current = 'c'.repeat(40);
const previous = 'p'.repeat(40);

let handle: DbHandle;
let queue: Queue;
let app: INestApplication;
/** A signed-in person: with the secret on, a route needs the proxy's secret and a signed-in person. */
let me: TestPerson;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  const api = await testApp(handle, queue, { proxySecrets: [current, previous] });
  app = api.app;
  me = await api.person();
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

const newPost = () => ({ title: `proxy test ${randomUUID()}` });

describe('requests that did not come through the web app proxy', () => {
  it('still answers the health checks, which the host calls directly', async () => {
    await request(app.getHttpServer()).get('/api/healthz').expect(200);
    await request(app.getHttpServer()).get('/api/readyz').expect(200);
    const publishing = await request(app.getHttpServer()).get('/api/status/publishing');
    expect([200, 503]).toContain(publishing.status);
    expect(publishing.body.postingService.mode).toBeDefined();
  });

  it('refuses to save a draft without the secret header, and saves nothing', async () => {
    const body = newPost();
    const response = await request(app.getHttpServer()).post('/api/drafts').send(body).expect(403);
    expect(response.body.message).toMatch(/nothing was changed/i);
    expect(await handle.db.select().from(drafts).where(eq(drafts.title, body.title))).toHaveLength(0);
  });

  it('refuses a wrong secret', async () => {
    await request(app.getHttpServer())
      .post('/api/drafts')
      .set(PROXY_SECRET_HEADER, 'x'.repeat(40))
      .send(newPost())
      .expect(403);
  });

  it('accepts the current secret and the previous one, so a rotation drops no request', async () => {
    await me.agent.post('/api/drafts').set(PROXY_SECRET_HEADER, current).send(newPost()).expect(201);
    await me.agent.post('/api/drafts').set(PROXY_SECRET_HEADER, previous).send(newPost()).expect(201);
  });
});

describe('reading the secrets from the environment', () => {
  it('turns the check off when no secret is set, as on a self-hosted copy', () => {
    expect(parseProxySecrets(undefined)).toEqual([]);
    expect(parseProxySecrets('')).toEqual([]);
  });

  it('takes up to two comma-separated secrets', () => {
    expect(parseProxySecrets(` ${current} , ${previous} `)).toEqual([current, previous]);
  });

  it('refuses to start with a short secret, which could be guessed', () => {
    expect(() => parseProxySecrets('short')).toThrow(/at least 32/);
  });

  it('refuses more than two secrets', () => {
    expect(() => parseProxySecrets([current, previous, 'z'.repeat(40)].join(','))).toThrow(/at most 2/);
  });
});
