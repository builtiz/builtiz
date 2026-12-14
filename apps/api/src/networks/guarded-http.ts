import { lookup as dnsLookup } from 'node:dns';
import { resolveTxt as dnsResolveTxt } from 'node:dns/promises';
import { request as httpRequest, type ClientRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { HttpFailure, type Http, type HttpAnswer, type HttpRequest } from '@builtiz/connectors';

/**
 * The one way Builtiz calls a network or reads a page a person linked to.
 *
 * Two rules live here and nowhere else. First, "was it sent": a call counts as
 * not sent only if the connection never opened; every failure after that may
 * have reached the network (the same rule as `http-client.ts`). Second, an
 * address that comes from outside (a handle's server, a link in a post, a
 * redirect) can never lead to a machine inside our own network: the name is
 * resolved here, every address it has is checked, and the connection is made
 * to exactly the address that was checked.
 */

const INSIDE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  INSIDE.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::', 96], // unspecified, loopback, and IPv4 addresses written the old "compatible" way
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2002::', 16], // 6to4: an IPv4 address inside an IPv6 one
  ['fec0::', 10],
  ['2001:db8::', 32],
] as const) {
  INSIDE.addSubnet(net, bits, 'ipv6');
}

/** True for an address inside a private, local or reserved range. An IPv4 address written as IPv6 is judged as IPv4. */
export function isInside(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return INSIDE.check(address, 'ipv4');
  if (kind !== 6) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return INSIDE.check(mapped[1]!, 'ipv4');
  if (/^::ffff:/i.test(address)) return true;
  return INSIDE.check(address, 'ipv6');
}

export interface GuardedHttpOptions {
  /** Tests and local demos only: lets calls reach this machine, over plain http. Never set in production. */
  allowLocal?: boolean;
}

const DEFAULT_MAX_BYTES = 1_000_000;

export function guardedHttp(options: GuardedHttpOptions = {}): Http {
  const allowLocal = options.allowLocal === true;

  function request(input: HttpRequest): Promise<HttpAnswer> {
    return new Promise((resolve, reject) => {
      let target: URL;
      try {
        target = new URL(input.url);
      } catch {
        return reject(new HttpFailure(false, 'not an address'));
      }
      const secure = target.protocol === 'https:';
      if (!secure && !(allowLocal && target.protocol === 'http:')) return reject(new HttpFailure(false, 'only https addresses are called'));
      if (!allowLocal && target.port !== '' && target.port !== '443') return reject(new HttpFailure(false, 'only the usual https port is called'));
      if (target.username || target.password) return reject(new HttpFailure(false, 'an address with a sign-in in it is not called'));
      const host = target.hostname.replace(/^\[|\]$/g, '');
      if (!allowLocal && isIP(host) !== 0 && isInside(host)) return reject(new HttpFailure(false, 'the address is inside a private network'));

      // Bytes are sent as they are, never copied: an image post's body can be tens of megabytes.
      const payload = input.bytes ? Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength) : input.json !== undefined ? Buffer.from(JSON.stringify(input.json)) : undefined;
      const maxBytes = input.maxBytes ?? DEFAULT_MAX_BYTES;
      let connected = false;
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let req: ClientRequest | undefined;
      const done = () => {
        settled = true;
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onAbort);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        done();
        if (error instanceof HttpFailure) return reject(error);
        reject(new HttpFailure(connected, error instanceof Error ? error.message : String(error)));
      };
      function onAbort() {
        fail(new Error('aborted'));
        req?.destroy();
      }
      if (input.signal?.aborted) return fail(new Error('aborted before sending'));

      req = (secure ? httpsRequest : httpRequest)(target, {
        method: input.method,
        headers: {
          ...(payload ? { 'content-length': payload.length } : input.stream ? { 'content-length': input.stream.length } : {}),
          ...(input.json !== undefined ? { 'content-type': 'application/json' } : {}),
          ...input.headers,
        },
        // A fresh connection per call keeps "connected" exact, and keeps the checked address the one that is used.
        agent: false,
        lookup(hostname, lookupOptions, callback) {
          dnsLookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
            if (error) return callback(error, '', 4);
            const list = addresses as unknown as Array<{ address: string; family: number }>;
            if (list.length === 0) return callback(new Error('the name has no address'), '', 4);
            if (!allowLocal && list.some((entry) => isInside(entry.address))) {
              return callback(new HttpFailure(false, 'the address is inside a private network'), '', 4);
            }
            // Node asks for one address or for all of them, depending on its version: answer in the shape it asked for.
            if ((lookupOptions as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
            callback(null, list[0]!.address, list[0]!.family);
          });
        },
      });

      timer = setTimeout(() => {
        fail(new Error(`no reply within ${input.timeoutMs} ms`));
        req?.destroy();
      }, input.timeoutMs);
      input.signal?.addEventListener('abort', onAbort, { once: true });

      req.on('socket', (socket) => {
        socket.once(secure ? 'secureConnect' : 'connect', () => {
          connected = true;
        });
      });
      req.on('error', fail);
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const answer = () => {
          if (settled) return;
          done();
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value;
          }
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
        };
        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          size += chunk.length;
          if (size > maxBytes) {
            if (input.cut) {
              chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
              answer();
            } else {
              fail(new Error(`the answer was larger than ${maxBytes} bytes`));
            }
            return void req?.destroy();
          }
          chunks.push(chunk);
        });
        res.on('error', fail);
        res.on('end', answer);
      });
      if (!input.stream) return void req.end(payload);
      // A file read as it is sent: each piece waits for the connection to take the last, so at most one piece of it is
      // held at a time. More or fewer bytes than said fails the call.
      const { length, body } = input.stream;
      const writing = req;
      void (async () => {
        let sent = 0;
        for await (const piece of body) {
          // An answer came before the whole body (a refusal mid-upload): the request is ended, not left half-written.
          if (settled) {
            writing.destroy();
            return;
          }
          sent += piece.length;
          if (sent > length) throw new Error('the file held more bytes than were said');
          // A connection that closes meanwhile ends the wait too; the call has failed then, and the loop stops.
          if (!writing.write(piece)) {
            await new Promise<void>((resume) => {
              // Whichever comes first ends the wait, and takes the other listener away: a long file pauses thousands of times.
              const done = () => {
                writing.off('drain', done);
                writing.off('close', done);
                resume();
              };
              writing.once('drain', done);
              writing.once('close', done);
            });
          }
        }
        if (sent !== length) throw new Error(`the file held ${sent} bytes, not the ${length} said`);
        writing.end();
      })().catch((error: unknown) => {
        fail(error);
        writing.destroy();
      });
    });
  }

  return { request };
}

/** A name's TXT records, each record's pieces joined. Empty when the name has none. */
export async function resolveTxt(name: string): Promise<string[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    // A name server that never answers must not hold a post: give up after 3 seconds.
    const late = new Promise<string[][]>((resolve) => {
      timer = setTimeout(() => resolve([]), 3_000);
    });
    return (await Promise.race([dnsResolveTxt(name), late])).map((pieces) => pieces.join(''));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
