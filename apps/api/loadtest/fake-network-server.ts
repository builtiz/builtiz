/**
 * A stand-in social network that runs in its own process, outside the worker
 * under test. It keeps a ledger of every post it accepts, so the load test can
 * count double sends even when a worker is killed mid-request.
 *
 * Faults are injected per request: a refusal before anything is stored, a
 * reply lost after the post is stored, and a reply that arrives after the
 * client has given up. Settings can change while it runs (POST /config).
 *
 * Run: node loadtest/fake-network-server.ts [port]
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface NetworkConfig {
  /** Median time to accept a post, in ms. Times follow a log-normal curve. */
  latencyMedianMs: number;
  /** 99th percentile time, in ms. */
  latencyP99Ms: number;
  /** Share of requests refused with a 503 before anything is stored. */
  refuseRate: number;
  /** Share of requests where the post is stored and the reply is never sent. */
  lostReplyRate: number;
  /** Share of requests where the post is stored after this many ms (past the client's timeout). */
  slowRate: number;
  slowMs: number;
}

export interface LedgerRecord {
  seq: number;
  postId: string;
  accountId: string | null;
  receivedAt: string;
  storedAt: string;
  outcome: 'ok' | 'lost-reply' | 'slow';
}

const defaults: NetworkConfig = {
  latencyMedianMs: 300,
  latencyP99Ms: 2_000,
  refuseRate: 0,
  lostReplyRate: 0,
  slowRate: 0,
  slowMs: 25_000,
};

/** A log-normal delay with the given median and 99th percentile. */
function sampleLatency(c: NetworkConfig): number {
  if (c.latencyMedianMs <= 0) return 0;
  const mu = Math.log(c.latencyMedianMs);
  const sigma = Math.max(0.01, (Math.log(Math.max(c.latencyP99Ms, c.latencyMedianMs + 1)) - mu) / 2.326);
  // Box-Muller
  const u = 1 - Math.random();
  const v = Math.random();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.min(60_000, Math.exp(mu + sigma * z));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export function startFakeNetwork(port: number, ledgerFile?: string): Promise<{ close(): Promise<void>; port: number }> {
  let config: NetworkConfig = { ...defaults };
  const ledger: LedgerRecord[] = [];
  const byPost = new Map<string, LedgerRecord[]>();
  const inFlightByAccount = new Map<string, number>();
  let seq = 0;
  let requests = 0;
  let refused = 0;
  let maxInFlightPerAccount = 0;
  let accountOverlaps = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  if (ledgerFile) writeFileSync(ledgerFile, '');

  function store(postId: string, accountId: string | null, receivedAt: Date, outcome: LedgerRecord['outcome']): LedgerRecord {
    const record: LedgerRecord = {
      seq: ++seq,
      postId,
      accountId,
      receivedAt: receivedAt.toISOString(),
      storedAt: new Date().toISOString(),
      outcome,
    };
    ledger.push(record);
    const list = byPost.get(postId) ?? [];
    list.push(record);
    byPost.set(postId, list);
    if (ledgerFile) appendFileSync(ledgerFile, `${JSON.stringify(record)}\n`);
    return record;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake');
    try {
      if (req.method === 'POST' && url.pathname === '/v1/posts') {
        const receivedAt = new Date();
        const body = await readJson(req);
        const postId = String(body.postId ?? '');
        const accountId = body.accountId ? String(body.accountId) : null;
        if (!postId) return send(res, 400, { error: 'postId missing' });
        requests += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (accountId) {
          const n = (inFlightByAccount.get(accountId) ?? 0) + 1;
          inFlightByAccount.set(accountId, n);
          if (n > 1) accountOverlaps += 1;
          maxInFlightPerAccount = Math.max(maxInFlightPerAccount, n);
        }
        const c = config;
        try {
          await sleep(sampleLatency(c));
          const roll = Math.random();
          if (roll < c.refuseRate) {
            refused += 1;
            return send(res, 503, { error: 'refused' });
          }
          if (roll < c.refuseRate + c.lostReplyRate) {
            store(postId, accountId, receivedAt, 'lost-reply');
            req.socket.destroy();
            return;
          }
          if (roll < c.refuseRate + c.lostReplyRate + c.slowRate) {
            await sleep(c.slowMs);
            const record = store(postId, accountId, receivedAt, 'slow');
            if (!res.destroyed) send(res, 201, { id: `fake-${record.seq}` });
            return;
          }
          // The post lands even if the client has gone away meanwhile (a worker killed mid-request):
          // that is what a real network does once it has the full request.
          const record = store(postId, accountId, receivedAt, 'ok');
          if (!res.destroyed) send(res, 201, { id: `fake-${record.seq}` });
          return;
        } finally {
          inFlight -= 1;
          if (accountId) inFlightByAccount.set(accountId, (inFlightByAccount.get(accountId) ?? 1) - 1);
        }
      }
      if (req.method === 'GET' && url.pathname === '/v1/posts') {
        const postId = url.searchParams.get('postId') ?? '';
        return send(res, 200, { records: byPost.get(postId) ?? [] });
      }
      if (req.method === 'GET' && url.pathname === '/ledger') {
        return send(res, 200, { records: ledger });
      }
      if (req.method === 'GET' && url.pathname === '/stats') {
        let doubles = 0;
        for (const list of byPost.values()) if (list.length > 1) doubles += 1;
        return send(res, 200, {
          requests,
          refused,
          creates: ledger.length,
          uniquePosts: byPost.size,
          postsCreatedMoreThanOnce: doubles,
          inFlight,
          maxInFlight,
          maxInFlightPerAccount,
          accountOverlaps,
          config,
        });
      }
      if (req.method === 'POST' && url.pathname === '/config') {
        const body = await readJson(req);
        config = { ...config, ...(body as Partial<NetworkConfig>) };
        return send(res, 200, config);
      }
      if (req.method === 'POST' && url.pathname === '/reset') {
        ledger.length = 0;
        byPost.clear();
        inFlightByAccount.clear();
        seq = requests = refused = maxInFlightPerAccount = accountOverlaps = maxInFlight = 0;
        config = { ...defaults };
        if (ledgerFile) writeFileSync(ledgerFile, '');
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 500, { error: String(error) });
    }
  });
  server.keepAliveTimeout = 5_000;
  // A worker under load holds many connections; do not let the server be the limit.
  server.maxConnections = 10_000;

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolve({
        port: actualPort,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 4100);
  const ledgerFile = process.argv[3];
  const { port: actual } = await startFakeNetwork(port, ledgerFile);
  console.log(`[fake-network] listening on ${actual}`);
}
