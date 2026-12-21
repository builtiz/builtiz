import { once } from 'node:events';
import { createServer, IncomingMessage, request, type Server, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { requestMetrics } from '../src/request-metrics.js';

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  server = undefined;
});

it('writes one aggregate line for HTTP errors and interrupted responses, then recovers in the next window', async () => {
  let now = 60_000;
  let monotonicNow = 200;
  const lines: string[] = [];
  const metrics = requestMetrics({ now: () => now, monotonicNow: () => monotonicNow, write: (line) => lines.push(line) });
  let aborted: Promise<unknown[]> | undefined;
  server = createServer((req, res) => {
    if (req.url === '/abort') {
      aborted = once(res, 'close');
      monotonicNow += 115;
      res.write('partial');
      return;
    }
    if (req.url?.includes('health-probe')) {
      monotonicNow += 5_000;
      res.writeHead(503).end();
      return;
    }
    if (req.url?.startsWith('/fixture/private/path')) {
      monotonicNow += 35;
      res.writeHead(503).end();
      return;
    }
    monotonicNow += 10;
    res.writeHead(200).end();
  });
  server.prependListener('request', metrics.observe);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No fixture HTTP server');
  const base = `http://127.0.0.1:${address.port}`;
  const get = (path: string) => new Promise<number | undefined>((resolve, reject) => {
    const call = request(base + path, { agent: false }, (reply) => {
      if (path === '/abort') reply.once('data', () => { reply.destroy(); resolve(reply.statusCode); });
      else {
        reply.resume();
        reply.once('end', () => resolve(reply.statusCode));
      }
    });
    call.once('error', reject);
    call.end();
  });
  for (const path of ['/api/healthz', '/api/readyz/', '/api/status', '/API/STATUS/PUBLISHING/']) {
    expect(await get(path + '?key=health-probe')).toBe(503);
  }
  expect(await get('/ok')).toBe(200);
  expect(await get('/fixture/private/path?secret=query')).toBe(503);
  expect(await get('/abort')).toBe(200);
  expect(aborted).toBeDefined();
  await aborted;
  expect(lines).toEqual([]);

  now = 120_000;
  metrics.flush();
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toMatch(/private|query|secret|health-probe|partial/);
  expect(JSON.parse(lines[0]!)).toEqual({
    event: 'api_request_summary', windowStart: '1970-01-01T00:01:00.000Z', windowEnd: '1970-01-01T00:02:00.000Z',
    requests: 3, failures: 2, p50Ms: 50, p95Ms: 115, p99Ms: 115,
  });

  expect(await get('/ok')).toBe(200);
  now = 180_000;
  metrics.flush();
  expect(JSON.parse(lines[1]!)).toEqual({
    event: 'api_request_summary', windowStart: '1970-01-01T00:02:00.000Z', windowEnd: '1970-01-01T00:03:00.000Z',
    requests: 1, failures: 0, p50Ms: 10, p95Ms: 10, p99Ms: 10,
  });
  now = 240_000;
  metrics.flush();
  now = 300_000;
  metrics.flush();
  expect(lines).toHaveLength(2);
});


it('keeps every sample in a busy interval, including durations above the finite histogram ceilings', () => {
  let elapsed = 0;
  const lines: string[] = [];
  const metrics = requestMetrics({ monotonicNow: () => elapsed, write: (line) => lines.push(line) });
  const socket = new Socket();
  const finish = (milliseconds: number, statusCode: number) => {
    const request = new IncomingMessage(socket);
    request.url = '/fixture';
    const response = new ServerResponse(request);
    response.statusCode = statusCode;
    metrics.observe(request, response);
    elapsed += milliseconds;
    response.emit('finish');
    response.emit('close');
  };
  for (let i = 0; i < 980; i++) finish(21, 429);
  for (let i = 0; i < 20; i++) finish(160_000, 504);
  metrics.flush();
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]!)).toMatchObject({
    requests: 1_000, failures: 20, p50Ms: 50, p95Ms: 50, p99Ms: 160_000,
  });
});
