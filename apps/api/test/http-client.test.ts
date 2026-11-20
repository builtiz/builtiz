import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { postJson, SendError } from '../src/http-client.js';

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
  }
});

/** A server whose handler gets each request after its body has fully arrived. */
async function serve(handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void): Promise<string> {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => handler(req, res));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function outcomeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof SendError) return error.outcome;
    throw error;
  }
}

describe('postJson: was the request sent?', () => {
  it('says "not sent" when nothing listens: the connection was refused before any byte left', async () => {
    const url = await serve(() => undefined);
    const port = Number(new URL(url).port);
    server!.close();
    server = undefined;
    expect(await outcomeOf(postJson(`http://127.0.0.1:${port}/x`, { a: 1 }, { timeoutMs: 2_000 }))).toBe('not_sent');
  });

  it('says "unknown" when the connection drops after the request was written', async () => {
    const url = await serve((req) => req.socket.destroy());
    expect(await outcomeOf(postJson(`${url}/x`, { a: 1 }, { timeoutMs: 2_000 }))).toBe('unknown');
  });

  it('says "unknown" when no reply comes before the timeout', async () => {
    const url = await serve(() => undefined);
    expect(await outcomeOf(postJson(`${url}/x`, { a: 1 }, { timeoutMs: 300 }))).toBe('unknown');
  });

  it('says "rejected" for a definite refusal (4xx)', async () => {
    const url = await serve((_req, res) => res.writeHead(400).end('{"error":"bad"}'));
    const error = await postJson(`${url}/x`, {}, { timeoutMs: 2_000 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SendError);
    expect((error as SendError).outcome).toBe('rejected');
    expect((error as SendError).status).toBe(400);
  });

  it('says "unknown" for 429 and 5xx: the network may have acted anyway', async () => {
    let status = 429;
    const url = await serve((_req, res) => res.writeHead(status).end());
    expect(await outcomeOf(postJson(`${url}/x`, {}, { timeoutMs: 2_000 }))).toBe('unknown');
    status = 503;
    expect(await outcomeOf(postJson(`${url}/x`, {}, { timeoutMs: 2_000 }))).toBe('unknown');
  });

  it('returns the parsed body on success', async () => {
    const url = await serve((_req, res) => res.writeHead(201, { 'content-type': 'application/json' }).end('{"id":"p1"}'));
    expect(await postJson(`${url}/x`, { a: 1 }, { timeoutMs: 2_000 })).toEqual({ status: 201, body: { id: 'p1' } });
  });

  it('says "not sent" when aborted before connecting', async () => {
    const url = await serve(() => undefined);
    const controller = new AbortController();
    controller.abort();
    expect(await outcomeOf(postJson(`${url}/x`, {}, { timeoutMs: 2_000, signal: controller.signal }))).toBe('not_sent');
  });
});
