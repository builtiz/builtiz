import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpFailure, type Http } from '@builtiz/connectors';
import type { DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Link previews for the composer: the card a network will show under a link. Pages are read only through the
 * guarded client, so an address inside our own network is never reached.
 */

// The smallest PNG: 1 by 1 pixel.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

let handle: DbHandle;
let queue: Queue;
let server: Server;
let page: string;
let hits: string[];
/** The API as it runs: the guarded client, which reaches nothing on this machine. */
let strictApi: TestApp;
/**
 * The API with a client that may reach the test server only, and sends every other address through the guarded
 * client, as production does. What the guarded client refused is kept, with whether it had connected.
 */
let localApi: TestApp;
const refusedElsewhere: Array<{ url: string; sent: boolean }> = [];

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://test').pathname;
    hits.push(path);
    const html = (head: string) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head>${head}</head><body><p>Hello</p></body></html>`);
    };
    if (path === '/launch') return html('<title>Fallback</title><meta property="og:title" content="We shipped &amp; it works"><meta property="og:description" content="The new composer is here."><meta property="og:image" content="/pixel.png">');
    if (path === '/big-picture') return html('<meta property="og:title" content="Big picture"><meta property="og:image" content="/big.png">');
    if (path === '/no-title') return html('<meta name="description" content="Nothing to call it">');
    if (path === '/to-metadata') {
      res.writeHead(302, { location: 'https://169.254.169.254/latest/meta-data/' });
      return void res.end();
    }
    if (path === '/pixel.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      return void res.end(PIXEL);
    }
    if (path === '/big.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      return void res.end(Buffer.alloc(200_000, 1));
    }
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<title>Not here</title>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  page = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  strictApi = await testApp(handle, queue);
  const local = guardedHttp({ allowLocal: true });
  const strict = guardedHttp();
  const http: Http = {
    async request(input) {
      if (input.url.startsWith(`${page}/`)) return local.request(input);
      try {
        return await strict.request(input);
      } catch (error) {
        if (error instanceof HttpFailure) refusedElsewhere.push({ url: input.url, sent: error.sent });
        throw error;
      }
    },
  };
  localApi = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, http) });
});
beforeEach(() => {
  hits = [];
  refusedElsewhere.length = 0;
});
afterAll(async () => {
  await strictApi.close();
  await localApi.close();
  await new Promise((resolve) => server.close(resolve));
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

const preview = (person: TestPerson, url: string) => person.agent.get('/api/link-previews').query({ url });
const UNREADABLE = "Builtiz couldn't read this page, so there is no link preview.";

describe('a link preview', () => {
  it("answers the page's site, title, description and picture", async () => {
    const maya = await localApi.person();
    const answer = expectStatus(await preview(maya, `${page}/launch`), 200);
    expect(answer.body).toEqual({
      url: `${page}/launch`,
      site: '127.0.0.1',
      title: 'We shipped & it works',
      description: 'The new composer is here.',
      image: `data:image/png;base64,${PIXEL.toString('base64')}`,
    });
  });

  it('leaves out a picture larger than 150 KB, and keeps the words', async () => {
    const maya = await localApi.person();
    const answer = expectStatus(await preview(maya, `${page}/big-picture`), 200);
    expect(answer.body).toMatchObject({ title: 'Big picture', description: '', image: null });
  });

  it('reads a page once in 10 minutes, however often the person types the link', async () => {
    const maya = await localApi.person();
    // An address no test has read yet.
    const url = `${page}/launch?from=cache-test`;
    const [first, second] = await Promise.all([preview(maya, url), preview(maya, url)]);
    expect(first.body).toEqual(second.body);
    expectStatus(await preview(maya, url), 200);
    expect(hits.filter((hit) => hit === '/launch')).toHaveLength(1);
  });

  it('answers "not found" in a sentence for a page with nothing to show', async () => {
    const maya = await localApi.person();
    for (const path of ['/no-title', '/missing']) {
      const answer = expectStatus(await preview(maya, `${page}${path}`), 404);
      expect(answer.body.message).toBe(UNREADABLE);
    }
  });

  it('never follows a redirect inside our own network', async () => {
    const maya = await localApi.person();
    const answer = expectStatus(await preview(maya, `${page}/to-metadata`), 404);
    expect(answer.body.message).toBe(UNREADABLE);
    // The guarded client refused the address the redirect named, before connecting.
    expect(refusedElsewhere.some((refusal) => refusal.url.startsWith('https://169.254.169.254/'))).toBe(true);
    expect(refusedElsewhere.every((refusal) => !refusal.sent)).toBe(true);
  });
});

describe('addresses inside our own network', () => {
  it('are never connected to, and answer no preview', async () => {
    const maya = await strictApi.person();
    for (const url of [`${page}/launch`, `https://127.0.0.1:${new URL(page).port}/launch`, 'https://127.0.0.1/', 'https://10.0.0.8/', 'http://10.1.2.3/admin', 'https://localhost/', 'https://169.254.169.254/latest/meta-data/']) {
      const answer = expectStatus(await preview(maya, url), 404);
      expect(answer.body.message, url).toBe(UNREADABLE);
    }
    expect(hits).toEqual([]);
  });
});

describe('what is refused', () => {
  it('another kind of address, a missing one, and one over 2,048 characters, in sentences', async () => {
    const maya = await strictApi.person();
    for (const url of ['ftp://example.com/file', 'javascript:alert(1)', 'file:///etc/passwd', 'not an address', '']) {
      const answer = expectStatus(await preview(maya, url), 400);
      expect(answer.body.message, url).toBe('Builtiz makes a link preview only for web addresses that start with http:// or https://.');
    }
    expectStatus(await maya.agent.get('/api/link-previews'), 400);
    const long = expectStatus(await preview(maya, `https://example.com/${'a'.repeat(2048)}`), 400);
    expect(long.body.message).toBe('This address is too long for a link preview. Send at most 2,048 characters.');
    expect(hits).toEqual([]);
  });

  it('nothing answers without a signed-in person', async () => {
    const answer = expectStatus(await strictApi.browser().get('/api/link-previews').query({ url: `${page}/launch` }), 401);
    expect(answer.body.message).toBe('Sign in to use Builtiz. Nothing was changed.');
    expect(hits).toEqual([]);
  });
});
