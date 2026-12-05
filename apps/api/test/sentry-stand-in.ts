import { createServer, type IncomingMessage, type Server } from 'node:http';
import { gunzipSync } from 'node:zlib';

/** One envelope as it arrived: its raw text (unzipped), and each item's type and payload. */
export interface Envelope {
  raw: string;
  items: Array<{ type: string; payload: unknown }>;
}

/** A stand-in Sentry on 127.0.0.1: keeps every envelope sent to it, or, with `hang`, never answers. */
export interface SentryStandIn {
  /** A DSN that points here (`http://public@127.0.0.1:<port>/1`). */
  dsn: string;
  envelopes: Envelope[];
  /** Waits until at least `count` envelopes have arrived, for at most 5 seconds. */
  waitFor(count: number): Promise<Envelope[]>;
  close(): Promise<void>;
}

export async function startSentryStandIn(options: { hang?: boolean } = {}): Promise<SentryStandIn> {
  const envelopes: Envelope[] = [];
  const open = new Set<IncomingMessage>();
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let body = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') body = gunzipSync(body);
      envelopes.push(parse(body.toString('utf8')));
      if (options.hang) {
        open.add(req);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    dsn: `http://public@127.0.0.1:${port}/1`,
    envelopes,
    async waitFor(count) {
      const until = Date.now() + 5_000;
      while (envelopes.length < count && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
      return envelopes;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function parse(raw: string): Envelope {
  const lines = raw.split('\n');
  const items: Envelope['items'] = [];
  // The envelope's own header first, then each item as a header line and a payload line.
  for (let at = 1; at < lines.length && lines[at] !== ''; at += 2) {
    const header = JSON.parse(lines[at]!) as { type: string };
    let payload: unknown = lines[at + 1];
    try {
      payload = JSON.parse(lines[at + 1] ?? '');
    } catch {
      // A payload that is not JSON stays text.
    }
    items.push({ type: header.type, payload });
  }
  return { raw, items };
}
