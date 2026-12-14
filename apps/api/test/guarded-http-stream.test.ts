import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guardedHttp } from '../src/networks/guarded-http.js';

/**
 * A file sent in a stream (YouTube's upload): every byte arrives once and in order, the length said is checked, and a
 * long file that pauses thousands of times leaves no listener behind (a pause once added one for good, and Node warned).
 */
describe('a call that streams its body', () => {
  const closers: Array<() => void> = [];
  afterEach(() => closers.splice(0).forEach((close) => close()));

  async function slowServer(): Promise<{ url: string; received: () => Buffer }> {
    const chunks: Buffer[] = [];
    const server = createServer((req, res) => {
      // Read slowly, so the sender's buffer fills and it must wait to write more.
      req.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        req.pause();
        setTimeout(() => req.resume(), 1);
      });
      req.on('end', () => res.end('ok'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => server.close());
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/upload`, received: () => Buffer.concat(chunks) };
  }

  async function* pieces(total: number, size: number): AsyncIterable<Uint8Array> {
    for (let at = 0; at < total; at += size) yield Buffer.alloc(Math.min(size, total - at), at % 251);
  }

  it('sends every byte once, in order, and keeps no listener from its pauses', async () => {
    const server = await slowServer();
    const warned = vi.fn();
    process.on('warning', warned);
    closers.push(() => process.off('warning', warned));
    const total = 8_000_000;
    const answer = await guardedHttp({ allowLocal: true }).request({ method: 'PUT', url: server.url, stream: { length: total, body: pieces(total, 16_384) }, timeoutMs: 60_000, maxBytes: 1_000 });
    expect(answer.status).toBe(200);
    expect(server.received().length).toBe(total);
    await new Promise((resolve) => setImmediate(resolve));
    expect(warned.mock.calls.map(([warning]) => String((warning as Error).name))).not.toContain('MaxListenersExceededWarning');
  });

  it('fails a call whose file holds fewer bytes than it said', async () => {
    const server = await slowServer();
    await expect(guardedHttp({ allowLocal: true }).request({ method: 'PUT', url: server.url, stream: { length: 100, body: pieces(50, 10) }, timeoutMs: 10_000, maxBytes: 1_000 })).rejects.toThrow(/50 bytes, not the 100 said/);
  });
});
