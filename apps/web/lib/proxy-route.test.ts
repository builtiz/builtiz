import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, HEAD, POST } from '../app/api/[[...path]]/route';

/**
 * The proxy route itself, end to end, for an assistant's sign-in link opened in a browser (failure audit and code
 * review, 9 Dec). A real HTTP server stands in for the API; `lib/proxy-rules.test.ts` covers the rules one by one.
 */

const SEARCH = '?response_type=code&client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A33418%2Fcallback&state=xyz&scope=drafts+posts';
const PAGE_LOAD = { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', accept: 'text/html' };
const SCRIPT_CALL = { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', accept: 'application/json' };

function openLink(headers: Record<string, string> = PAGE_LOAD): Promise<Response> {
  const request = new NextRequest(`https://app.builtiz.test/api/auth/oauth2/authorize${SEARCH}`, { method: 'GET', headers });
  return GET(request, { params: Promise.resolve({ path: ['auth', 'oauth2', 'authorize'] }) });
}

let api: Server | undefined;
async function standIn(handler: Parameters<typeof createServer>[1]): Promise<void> {
  api = createServer(handler);
  await new Promise<void>((resolve) => api!.listen(0, '127.0.0.1', resolve));
  process.env.API_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
}
afterEach(async () => {
  api?.closeAllConnections();
  await new Promise((resolve) => (api ? api.close(resolve) : resolve(undefined)));
  api = undefined;
  delete process.env.API_URL;
});

const pageFor = `/assistants/allow?authorize=${encodeURIComponent(SEARCH.slice(1))}`;

describe('an assistant\'s sign-in link opened in a browser', () => {
  it('opens the permission screen, which says Builtiz did not answer, when the API cannot be reached', async () => {
    await standIn(() => undefined);
    const closed = process.env.API_URL!;
    api!.close();
    api = undefined;
    process.env.API_URL = closed;
    const answer = await openLink();
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe(pageFor);
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('does the same when the API answers with an error, JSON or a host\'s page', async () => {
    await standIn((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' }).end('{"message":"down"}');
    });
    expect((await openLink()).headers.get('location')).toBe(pageFor);
    api!.removeAllListeners('request');
    api!.on('request', (_request, response) => {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>Bad gateway</h1>');
    });
    expect((await openLink()).headers.get('location')).toBe(pageFor);
  });

  it('passes on what the API decided: its own redirect, or a refusal such as too many tries', async () => {
    await standIn((_request, response) => {
      response.writeHead(302, { location: 'https://app.builtiz.test/assistants/allow?sig=1' }).end();
    });
    const sent = await openLink();
    expect(sent.status).toBe(302);
    expect(sent.headers.get('location')).toBe('https://app.builtiz.test/assistants/allow?sig=1');
    api!.removeAllListeners('request');
    api!.on('request', (_request, response) => {
      response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60' }).end('{"message":"Too many tries."}');
    });
    const refused = await openLink();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ message: 'Too many tries.' });
  });

  it('answers a script\'s call in JSON, never with a page', async () => {
    await standIn((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' }).end('{"message":"down"}');
    });
    const answer = await openLink(SCRIPT_CALL);
    expect(answer.status).toBe(503);
    expect(answer.headers.get('location')).toBeNull();
  });
});

describe('the health check, through the web app', () => {
  const healthz = () => GET(new NextRequest('https://app.builtiz.test/api/healthz', { method: 'GET', headers: { accept: '*/*' } }), { params: Promise.resolve({ path: ['healthz'] }) });
  afterEach(() => vi.unstubAllEnvs());

  it('answers the API\'s commit, and the web app\'s own in a header, so a merge can be checked live (9 Dec)', async () => {
    await standIn((request, response) => {
      response.writeHead(request.url === '/api/healthz' ? 200 : 404, { 'content-type': 'application/json' }).end('{"status":"ok","commit":"e9f4e7d0c1b2a3948576e9f4e7d0c1b2a3948576"}');
    });
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
    const answer = await healthz();
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ status: 'ok', commit: 'e9f4e7d0c1b2a3948576e9f4e7d0c1b2a3948576' });
    expect(answer.headers.get('x-builtiz-web-commit')).toBe('aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
  });

  it('leaves the header out where the host names no commit, and still answers', async () => {
    await standIn((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok","commit":null}');
    });
    for (const value of ['', 'not a commit']) {
      vi.stubEnv('VERCEL_GIT_COMMIT_SHA', value);
      const answer = await healthz();
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ status: 'ok', commit: null });
      expect(answer.headers.get('x-builtiz-web-commit')).toBeNull();
    }
  });

  it('still names the web app\'s commit when the API is down or answers a host\'s page, just after a merge (code review, 9 Dec)', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
    await standIn((_request, response) => {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>Bad gateway</h1>');
    });
    const page = await healthz();
    expect(page.status).toBe(502);
    expect(page.headers.get('x-builtiz-web-commit')).toBe('aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
    const closed = process.env.API_URL!;
    api!.close();
    api = undefined;
    process.env.API_URL = closed;
    const down = await healthz();
    expect(down.status).toBe(502);
    expect(down.headers.get('x-builtiz-web-commit')).toBe('aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
  });

  it('names the web app\'s commit on the health check only', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'aaaaaaa0c1b2a3948576e9f4e7d0c1b2a3948576');
    await standIn((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"signedIn":false}');
    });
    const me = await GET(new NextRequest('https://app.builtiz.test/api/me', { method: 'GET', headers: { accept: 'application/json' } }), { params: Promise.resolve({ path: ['me'] }) });
    expect(me.status).toBe(200);
    expect(me.headers.get('x-builtiz-web-commit')).toBeNull();
  });
});

describe("a post's image, fetched by a network while the post is sent", () => {
  const POST = '7a3ede54-63b9-4772-81ee-767425408f9b';
  const MEDIA = '7d8d551a-432b-4cc2-a531-4c9641905c7f';
  const MARK = 'a'.repeat(43);
  function fetchImage(method: 'GET' | 'HEAD'): Promise<Response> {
    const request = new NextRequest(`https://app.builtiz.test/api/post-images/${POST}/${MEDIA}/${MARK}`, { method, headers: { 'user-agent': 'facebookexternalhit/1.1' } });
    return (method === 'GET' ? GET : HEAD)(request, { params: Promise.resolve({ path: ['post-images', POST, MEDIA, MARK] }) });
  }

  it('passes the image on, never kept by a cache, with its length; HEAD too', async () => {
    const seen: string[] = [];
    await standIn((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '4', 'cache-control': 'private, max-age=3600' }).end(request.method === 'HEAD' ? undefined : 'jpeg');
    });
    const got = await fetchImage('GET');
    expect(got.status).toBe(200);
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(got.headers.get('content-length')).toBe('4');
    expect(await got.text()).toBe('jpeg');
    const head = await fetchImage('HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(seen).toEqual([`GET /api/post-images/${POST}/${MEDIA}/${MARK}`, `HEAD /api/post-images/${POST}/${MEDIA}/${MARK}`]);
  });

  it("answers the API's miss as it is, a 404 nobody keeps", async () => {
    await standIn((_request, response) => {
      response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"There is no image at this address."}');
    });
    const got = await fetchImage('GET');
    expect(got.status).toBe(404);
    expect(got.headers.get('cache-control')).toBe('no-store');
  });
});

describe('giving missed posts new times through the web app', () => {
  it.each([['schedule', 'navigate'], ['recover-missed', 'cors']] as const)('marks %s as a browser request and preserves a conflict', async (action, mode) => {
    const id = '69886c30-709c-4263-aa28-8dabcd17b1a9';
    const path = ['drafts', id, action];
    const origin = 'https://app.builtiz.test';
    const conflict = { code: 'missed_post_changed', message: 'Refresh the page.' };
    const calls: unknown[] = [];
    await standIn((request, response) => {
      calls.push({ path: request.url, mode: request.headers['x-builtiz-fetch-mode'] });
      response.writeHead(409, { 'content-type': 'application/json' });
      response.end(JSON.stringify(conflict));
    });
    const request = new NextRequest(`${origin}/api/${path.join('/')}`, {
      method: 'POST',
      headers: {
        origin, 'content-type': 'application/json', 'x-builtiz-client': 'web',
        ...(mode === 'cors' ? SCRIPT_CALL : {}),
      },
      body: JSON.stringify({ revision: 1, socialAccountId: id }),
    });
    const answer = await POST(request, { params: Promise.resolve({ path }) });
    expect(calls).toEqual([{ path: `/api/drafts/${id}/${action}`, mode }]);
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual(conflict);
  });
});

describe('server error references', () => {
  it.each([
    ['123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174000'],
    ['secret-canary', null],
  ])('passes only valid upstream reference %s', async (reference, expected) => {
    await standIn((request, response) => {
      expect(request.headers['x-builtiz-reference']).toBeUndefined();
      response.writeHead(503, { 'content-type': 'application/json', 'x-builtiz-reference': reference }).end('{}');
    });
    const request = new NextRequest('https://app.builtiz.test/api/plan', { headers: { 'x-builtiz-reference': 'spoofed-secret', ...SCRIPT_CALL } });
    const response = await GET(request, { params: Promise.resolve({ path: ['plan'] }) });
    expect(response.headers.get('x-builtiz-reference')).toBe(expected);
  });
});

describe('support handoff', () => {
  it.each([
    ['sup_0123456789abcdef0123456789abcdef', 'sup_0123456789abcdef0123456789abcdef'],
    ['invalid-reference', null],
  ])('keeps only a valid receipt for an accepted support POST (%s)', async (reference, expected) => {
    await standIn((request, response) => {
      expect(request.method).toBe('POST');
      expect(request.url).toBe('/api/support');
      expect(request.headers['x-builtiz-reference']).toBeUndefined();
      response.writeHead(202, { 'content-type': 'application/json', 'x-builtiz-reference': reference }).end('{"accepted":true}');
    });
    const request = new NextRequest('https://app.builtiz.test/api/support', { method: 'POST', headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', origin: 'https://app.builtiz.test' }, body: JSON.stringify({ topic: 'Help', message: 'A question' }) });
    const response = await POST(request, { params: Promise.resolve({ path: ['support'] }) });
    expect(response.status).toBe(202);
    expect(response.headers.get('x-builtiz-reference')).toBe(expected);
  });
});

describe('billing mode on the plan routes', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([['live', 'live'], ['sandbox', 'sandbox'], ['off', 'off'], ['unknown', 'off'], [undefined, 'sandbox']])(
    'passes the server-controlled mode for %s and strips the browser header elsewhere',
    async (setting, expected) => {
      vi.stubEnv('BILLING', setting);
      vi.stubEnv('PADDLE_SANDBOX_CLIENT_TOKEN', 'test_builtiz_checkout');
      const upstream: Array<string | string[] | undefined> = [];
      await standIn((request, response) => {
        upstream.push(request.headers['x-builtiz-billing-mode']);
        response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      });
      const origin = 'https://app.builtiz.test';
      const headers = { ...SCRIPT_CALL, 'x-builtiz-billing-mode': 'forged' };
      const plan = await GET(new NextRequest(origin + '/api/plan', { headers }), { params: Promise.resolve({ path: ['plan'] }) });
      expect(plan.status).toBe(200);
      const checkout = await POST(new NextRequest(origin + '/api/plan/checkout', {
        method: 'POST',
        headers: { ...headers, origin, 'content-type': 'application/json', 'x-builtiz-client': 'web' },
        body: JSON.stringify({ plan: 'builder', billingInterval: 'month' }),
      }), { params: Promise.resolve({ path: ['plan', 'checkout'] }) });
      expect(checkout.status).toBe(expected === 'sandbox' ? 200 : 503);
      const me = await GET(new NextRequest(origin + '/api/me', { headers }), { params: Promise.resolve({ path: ['me'] }) });
      expect(me.status).toBe(200);
      expect(upstream).toEqual(expected === 'sandbox' ? [expected, expected, undefined] : [expected, undefined]);
    },
  );
});
