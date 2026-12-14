import { request as httpRequest, type ClientRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/**
 * What a failed send means for the post (architecture: Publishing pipeline, Outcomes).
 * not_sent: provably nothing left this machine, so trying again is safe.
 * rejected: the network answered with a definite refusal.
 * unknown: the request may have reached the network; never send it again without a check.
 */
export type SendOutcome = 'not_sent' | 'rejected' | 'unknown';

/**
 * Two more things a network's connector can say, both answered by the network before it wrote anything:
 * auth: it refused our sign-in, so the post goes on hold until the person reconnects.
 * limited: it asked us to wait until a time it named.
 * held_by_builtiz: Builtiz's own account there cannot post for now (X out of credit): the post waits, scheduled.
 */
export type NetworkOutcome = SendOutcome | 'auth' | 'limited' | 'held_by_builtiz';

export class SendError extends Error {
  constructor(
    readonly outcome: NetworkOutcome,
    message: string,
    readonly status?: number,
    /**
     * `problem`: our own code for the sentence the person sees. `retryAt`: when a limited post may be sent. `postKey`:
     * the network's own name for a post it took and is still finishing (`processing`), written with the outcome.
     */
    readonly more: { problem?: string; retryAt?: Date; postKey?: string } = {},
  ) {
    super(message);
    this.name = 'SendError';
  }
}

export interface SendOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/**
 * One POST, no retry. The only place that decides whether a failed request was
 * sent: it counts as not sent only if the connection never opened (refused,
 * name not found, timed out or aborted while connecting). Every error after the
 * connection opened, a reset or a timeout included, is unknown.
 */
export function postJson(url: string, body: unknown, options: SendOptions): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload = Buffer.from(JSON.stringify(body));
    const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
    let connected = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let req: ClientRequest | undefined;
    function onAbort() {
      fail(new Error('aborted'));
      req?.destroy();
    }

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (error instanceof SendError) return reject(error);
      const message = error instanceof Error ? error.message : String(error);
      reject(new SendError(connected ? 'unknown' : 'not_sent', message));
    };

    if (options.signal?.aborted) return fail(new Error('aborted before sending'));

    req = request(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': payload.length, ...options.headers },
      // A fresh connection per call keeps "connected" exact: a reused socket would hide the connect phase.
      agent: false,
    });

    timer = setTimeout(() => {
      fail(new Error(`no reply within ${options.timeoutMs} ms`));
      req?.destroy();
    }, options.timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    req.on('socket', (socket) => {
      // A TLS socket is ready to carry the request once the handshake is done; a plain one once connected.
      socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        connected = true;
      });
    });
    req.on('error', fail);
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', fail);
      res.on('end', () => {
        if (settled) return;
        const status = res.statusCode ?? 0;
        const text = Buffer.concat(chunks).toString('utf8');
        if (status >= 200 && status < 300) {
          settled = true;
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onAbort);
          let parsed: unknown = text;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            // keep the raw text
          }
          return resolve({ status, body: parsed });
        }
        const outcome: SendOutcome = status === 429 || status >= 500 ? 'unknown' : 'rejected';
        fail(new SendError(outcome, `answered ${status}: ${text.slice(0, 200)}`, status));
      });
    });
    req.end(payload);
  });
}
