import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpFailure } from '@builtiz/connectors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guardedHttp, isInside } from '../src/networks/guarded-http.js';
import { newTokenKey, readTokenKeys } from '../src/networks/secrets.js';

describe('addresses inside a private network', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::127.0.0.1', '2002:7f00:1::', 'fec0::1', '64:ff9b:1::1', '100::1', 'not an address'])(
    '%s is inside',
    (address) => expect(isInside(address)).toBe(true),
  );
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is outside', (address) => expect(isInside(address)).toBe(false));
});

describe('the guarded client', () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/big') return void res.end('x'.repeat(5000));
      if (req.url === '/hang') return;
      if (req.url === '/cut') return void req.socket.destroy();
      res.writeHead(418, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ method: req.method }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const failure = async (promise: Promise<unknown>): Promise<HttpFailure> => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof HttpFailure) return error;
      throw error;
    }
    throw new Error('the call did not fail');
  };

  it('never calls an address inside our own network, a plain http address, or an odd port', async () => {
    const http = guardedHttp();
    for (const address of [`${url}/`, 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/latest/meta-data', 'https://localhost/', 'https://user:pass@example.com/', 'https://example.com:8443/', 'ftp://example.com/', 'nonsense']) {
      const error = await failure(http.request({ method: 'GET', url: address, timeoutMs: 2_000 }));
      // Nothing left this machine.
      expect(error.sent, address).toBe(false);
    }
  });

  it('checks the address a name leads to, not only the name: a name for this machine is refused by the guard itself', async () => {
    // "localhost" is a name, so only the check after the lookup can refuse it. A refused connection would say something else.
    const error = await failure(guardedHttp().request({ method: 'GET', url: 'https://localhost/', timeoutMs: 2_000 }));
    expect(error.message).toBe('the address is inside a private network');
    expect(error.sent).toBe(false);
  });

  it('answers any status, and says "sent" only once the connection opened', async () => {
    const http = guardedHttp({ allowLocal: true });
    const answer = await http.request({ method: 'POST', url: `${url}/x`, json: { a: 1 }, timeoutMs: 2_000 });
    expect(answer.status).toBe(418);
    expect(JSON.parse(answer.body.toString())).toEqual({ method: 'POST' });
    // Refused before connecting: not sent.
    expect((await failure(http.request({ method: 'POST', url: 'http://127.0.0.1:1/', json: {}, timeoutMs: 2_000 }))).sent).toBe(false);
    // Cut after connecting, or no reply in time: it may have been sent.
    expect((await failure(http.request({ method: 'POST', url: `${url}/cut`, json: {}, timeoutMs: 2_000 }))).sent).toBe(true);
    expect((await failure(http.request({ method: 'POST', url: `${url}/hang`, json: {}, timeoutMs: 300 }))).sent).toBe(true);
  });

  it('stops reading an answer that is too large, or cuts it when asked to', async () => {
    const http = guardedHttp({ allowLocal: true });
    expect((await failure(http.request({ method: 'GET', url: `${url}/big`, timeoutMs: 2_000, maxBytes: 100 }))).message).toContain('larger');
    const cut = await http.request({ method: 'GET', url: `${url}/big`, timeoutMs: 2_000, maxBytes: 100, cut: true });
    expect(cut.body.length).toBe(100);
  });
});

describe('stored sign-ins', () => {
  const keys = readTokenKeys(newTokenKey())!;

  it('are unreadable as stored, and readable only on the row they belong to', () => {
    const stored = keys.encrypt('{"refreshJwt":"canary-pass"}', 'social_account_secrets:a:secrets');
    expect(stored).not.toContain('canary');
    expect(keys.decrypt(stored, 'social_account_secrets:a:secrets')).toBe('{"refreshJwt":"canary-pass"}');
    expect(() => keys.decrypt(stored, 'social_account_secrets:b:secrets')).toThrow();
    // The same text is stored differently each time.
    expect(keys.encrypt('x', 'r')).not.toBe(keys.encrypt('x', 'r'));
  });

  it('sign an address the same way every time, checked by any key still held, and by no other value or purpose', () => {
    const oldKey = newTokenKey(new Date('2026-01-01'));
    const newKey = newTokenKey(new Date('2026-06-01'));
    const old = readTokenKeys(oldKey)!;
    const mark = old.sign('post-image', 'p1/m1');
    expect(mark).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(old.sign('post-image', 'p1/m1')).toBe(mark);
    expect(old.verify('post-image', 'p1/m1', mark)).toBe(true);
    expect(old.verify('post-image', 'p1/m2', mark)).toBe(false);
    expect(old.verify('other-purpose', 'p1/m1', mark)).toBe(false);
    expect(old.verify('post-image', 'p1/m1', mark.slice(0, 42))).toBe(false);
    expect(old.verify('post-image', 'p1/m1', '')).toBe(false);
    // A rotation: the newer key signs, the older one still checks what it signed until it is removed.
    const both = readTokenKeys(`${newKey},${oldKey}`)!;
    expect(both.verify('post-image', 'p1/m1', mark)).toBe(true);
    expect(both.sign('post-image', 'p1/m1')).not.toBe(mark);
    expect(readTokenKeys(newKey)!.verify('post-image', 'p1/m1', mark)).toBe(false);
  });

  it('can still be read after a newer key is put first, and not once their key is removed', () => {
    const oldKey = newTokenKey(new Date('2026-01-01'));
    const newKey = newTokenKey(new Date('2026-06-01'));
    const stored = readTokenKeys(oldKey)!.encrypt('pass', 'row');
    expect(readTokenKeys(`${newKey},${oldKey}`)!.decrypt(stored, 'row')).toBe('pass');
    expect(readTokenKeys(`${newKey},${oldKey}`)!.encrypt('pass', 'row').startsWith('k20260601.')).toBe(true);
    expect(() => readTokenKeys(newKey)!.decrypt(stored, 'row')).toThrow();
  });

  it('a changed value is refused, and a wrong setting stops the start without showing the value', () => {
    const stored = keys.encrypt('pass', 'row');
    const parts = stored.split('.');
    parts[2] = Buffer.from('other').toString('base64url');
    expect(() => keys.decrypt(parts.join('.'), 'row')).toThrow();
    // A check value cut short is refused, not accepted as a weaker check.
    const short = stored.split('.');
    short[3] = Buffer.from(short[3]!, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => keys.decrypt(short.join('.'), 'row')).toThrow();
    expect(readTokenKeys(undefined)).toBeUndefined();
    expect(readTokenKeys('  ')).toBeUndefined();
    for (const wrong of ['short:abcd', 'nokey', `a:${Buffer.alloc(32).toString('base64')},a:${Buffer.alloc(32).toString('base64')}`]) {
      expect(() => readTokenKeys(wrong)).toThrow(/TOKEN_KEYS/);
      try {
        readTokenKeys(wrong);
      } catch (error) {
        expect((error as Error).message).not.toContain(wrong);
      }
    }
  });
});
