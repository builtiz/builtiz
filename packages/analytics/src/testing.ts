import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { POSTHOG_HOST } from './transport.js';

/**
 * A stand-in for PostHog over real HTTP, for tests: it takes event batches (as `posthog-node` sends them) and
 * bulk deletions (as `person.ts` sends them), and keeps what arrived, in order. It stands in for PostHog only;
 * tests run against real Postgres.
 */
export interface PostHogStandIn {
  /** Its address, for `posthogDeleter({ apiHost })`. */
  readonly url: string;
  /** A `fetch` that sends what would go to PostHog's EU Cloud here instead, for `posthogTransport(key, { fetch })`. */
  readonly fetch: typeof fetch;
  /** What arrived, in order. */
  readonly received: Array<
    | { kind: 'events'; distinctIds: string[]; events: string[] }
    | { kind: 'delete'; projectId: string; distinctIds: string[]; deleteEvents: boolean; deleteRecordings: boolean; authorization: string }
  >;
  /** How the next deletions are answered: PostHog's 202 by default. */
  deleteAnswer: { status: number; body?: unknown; raw?: string } | 'hang';
  close(): Promise<void>;
}

export async function startPostHogStandIn(): Promise<PostHogStandIn> {
  const received: PostHogStandIn['received'] = [];
  const server = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      const text = (req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8');
      const path = new URL(req.url ?? '/', 'http://stand-in').pathname;
      const deletion = /^\/api\/projects\/([^/]+)\/persons\/bulk_delete\/$/.exec(path);
      if (req.method === 'POST' && deletion) {
        const body = JSON.parse(text) as { distinct_ids?: string[]; delete_events?: boolean; delete_recordings?: boolean };
        received.push({
          kind: 'delete',
          projectId: decodeURIComponent(deletion[1]!),
          distinctIds: body.distinct_ids ?? [],
          deleteEvents: body.delete_events === true,
          deleteRecordings: body.delete_recordings === true,
          authorization: String(req.headers.authorization ?? ''),
        });
        const answer = stand.deleteAnswer;
        if (answer === 'hang') return;
        res.writeHead(answer.status, { 'content-type': 'application/json' });
        const ids = body.distinct_ids ?? [];
        if (answer.raw !== undefined) return void res.end(answer.raw);
        res.end(
          JSON.stringify(
            'body' in answer ? answer.body : {
              persons_found: ids.length,
              persons_deleted: 0,
              persons_queued_for_deletion: ids.length,
              events_queued_for_deletion: true,
              recordings_queued_for_deletion: true,
              deletion_errors: [],
            },
          ),
        );
        return;
      }
      if (req.method === 'POST' && (path === '/i/v1/analytics/events' || path.startsWith('/batch'))) {
        const body = JSON.parse(text) as { batch?: Array<{ distinct_id?: string; event?: string }> };
        const batch = body.batch ?? [];
        received.push({ kind: 'events', distinctIds: batch.map((e) => String(e.distinct_id)), events: batch.map((e) => String(e.event)) });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"status":1}');
        return;
      }
      res.writeHead(404);
      res.end();
    })().catch(() => {
      res.writeHead(400);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stand: PostHogStandIn = {
    url,
    received,
    deleteAnswer: { status: 202 },
    fetch: (input, init) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return fetch(target.startsWith(POSTHOG_HOST) ? url + target.slice(POSTHOG_HOST.length) : target, init);
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return stand;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on('data', (part: Buffer) => parts.push(part));
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
