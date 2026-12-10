import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { GET } from '../app/api/[[...path]]/route';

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
