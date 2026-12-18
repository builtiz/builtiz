import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for a Bluesky server, for tests and local demos. It answers
 * the calls the connector makes, in the shapes read from Bluesky's own
 * documentation and published server code on 22 Nov 2026, and keeps a ledger
 * of every record it stored, so a test can count what "Bluesky" really has.
 * It is never used in production.
 */

/** A distinct, CID-shaped identifier for each stand-in record version, hashing the fixture's JSON. */
function recordCid(record: Record<string, unknown>): string {
  const digest = createHash('sha256').update(JSON.stringify(record)).digest();
  const bytes = Buffer.concat([Buffer.from([1, 0x71, 0x12, 32]), digest]);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let encoded = 'b';
  for (let bit = 0; bit < bytes.length * 8; bit += 5) {
    const byte = Math.floor(bit / 8);
    const pair = (bytes[byte]! << 8) | (bytes[byte + 1] ?? 0);
    encoded += alphabet[(pair >> (11 - bit % 8)) & 31];
  }
  return encoded;
}

/** What the next create call does. */
export type CreateStep =
  | 'ok'
  /** Stored, but the connection is cut before the reply. */
  | 'lost_reply'
  /** A server error, and nothing stored. */
  | 'error_unsent'
  /** The pass has ended (answered before any write). */
  | 'expired'
  | 'limited'
  | 'refused'
  /** An upload the post names was deleted before the create: refused, and nothing stored. */
  | 'blob_gone'
  | 'takedown';

export interface StandInAccount {
  handle: string;
  did: string;
  appPassword: string;
  name: string;
  /** The picture its profile shows; null: none. Change it to stand for a person who changed their picture. */
  avatar: string | null;
}

export interface BlueskyStandIn {
  url: string;
  /** Every record stored, in order. */
  records: Array<{ did: string; rkey: string; record: Record<string, unknown> }>;
  /** How many create calls arrived. */
  creates: number;
  refreshes: number;
  uploads: number;
  /** Every file uploaded and still kept, by its id: what a post may name. */
  blobs: Map<string, { size: number; mimeType: string }>;
  /** The next uploads answer this status and keep nothing. */
  failUploads(n: number, status?: number): void;
  /** Every upload no post uses yet is deleted, as Bluesky does after some minutes. */
  forgetBlobs(): void;
  /** The names of the headers of every call, in order (to check that nothing adds its own, such as a tracing header). */
  headerNames: string[][];
  addAccount(handle: string, appPassword?: string, name?: string): StandInAccount;
  /** Scripts the next create calls; any call past the script succeeds. */
  next(...steps: CreateStep[]): void;
  /** Every pass handed out so far stops working, as when their time runs out. */
  expirePasses(): void;
  /** Every renewing pass stops working too, as when the person deletes the app password. */
  endSignIns(): void;
  failReads(n: number): void;
  recordsOf(did: string, rkey?: string): number;
  /** A page to link to, with a title, a description and an image. */
  pageUrl: string;
  close(): Promise<void>;
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
let counter = 0;

function didFor(handle: string): string {
  let out = '';
  let seed = 0;
  for (const ch of handle) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  for (let i = 0; i < 24; i += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    out += ALPHABET[seed % 32];
  }
  return `did:plc:${out}`;
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export async function startBlueskyStandIn(options: { port?: number; accessSeconds?: number } = {}): Promise<BlueskyStandIn> {
  const accounts = new Map<string, StandInAccount>();
  const live = new Map<string, { did: string; kind: 'access' | 'refresh' }>();
  const script: CreateStep[] = [];
  let failingReads = 0;
  let failingUploads = { n: 0, status: 502 };

  const pass = (did: string, kind: 'access' | 'refresh') => {
    const seconds = kind === 'access' ? (options.accessSeconds ?? 7200) : 90 * 86_400;
    counter += 1;
    const payload = Buffer.from(JSON.stringify({ sub: did, scope: kind, exp: Math.floor(Date.now() / 1000) + seconds, jti: counter })).toString('base64url');
    const value = `stand.${payload}.in`;
    live.set(value, { did, kind });
    return value;
  };
  const session = (account: StandInAccount) => ({
    did: account.did,
    handle: account.handle,
    accessJwt: pass(account.did, 'access'),
    refreshJwt: pass(account.did, 'refresh'),
    active: true,
  });

  const stand: BlueskyStandIn = {
    url: '',
    pageUrl: '',
    records: [],
    creates: 0,
    refreshes: 0,
    uploads: 0,
    blobs: new Map(),
    failUploads: (n, status = 502) => void (failingUploads = { n, status }),
    forgetBlobs: () => stand.blobs.clear(),
    headerNames: [],
    addAccount(handle, appPassword = 'abcd-efgh-ijkl-mnop', name = '') {
      const account = { handle, did: didFor(handle), appPassword, name, avatar: 'https://cdn.example.test/avatar.png' as string | null };
      accounts.set(handle, account);
      return account;
    },
    next: (...steps) => void script.push(...steps),
    expirePasses() {
      for (const [value, entry] of live) if (entry.kind === 'access') live.delete(value);
    },
    endSignIns: () => live.clear(),
    failReads: (n) => void (failingReads = n),
    recordsOf: (did, rkey) => stand.records.filter((r) => r.did === did && (rkey === undefined || r.rkey === rkey)).length,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    res.writeHead(status, { 'content-type': typeof value === 'string' ? 'text/html' : 'application/json', 'content-length': body.length, ...headers });
    res.end(body);
  };
  const read = (req: IncomingMessage) =>
    new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  const bearer = (req: IncomingMessage, kind: 'access' | 'refresh') => {
    const value = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const entry = live.get(value);
    return entry && entry.kind === kind ? { ...entry, value } : undefined;
  };
  const byDid = (did: string) => [...accounts.values()].find((a) => a.did === did);

  const server: Server = createServer((req, res) => {
    stand.headerNames.push(Object.keys(req.headers));
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const method = url.pathname.replace('/xrpc/', '');
      const raw = req.method === 'POST' ? await read(req) : Buffer.alloc(0);
      const input = () => {
        try {
          return JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        } catch {
          return {};
        }
      };

      if (url.pathname === '/page') {
        return send(
          res,
          200,
          `<html><head><title>Plain title</title><meta property="og:title" content="A page about Builtiz"><meta property="og:description" content="What the page says."><meta property="og:image" content="/image.png"></head><body><meta property="og:title" content="ignored"></body></html>`,
        );
      }
      if (url.pathname === '/image.png') return send(res, 200, PNG, { 'content-type': 'image/png' });
      if (url.pathname.startsWith('/plc/')) {
        const account = byDid(decodeURIComponent(url.pathname.slice(5)));
        if (!account) return send(res, 404, { message: 'DID not registered' });
        return send(res, 200, {
          id: account.did,
          alsoKnownAs: [`at://${account.handle}`],
          service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: stand.url }],
        });
      }
      switch (method) {
        case 'com.atproto.identity.resolveHandle': {
          const account = accounts.get(url.searchParams.get('handle') ?? '');
          return account ? send(res, 200, { did: account.did }) : send(res, 400, { error: 'InvalidRequest', message: 'Unable to resolve handle' });
        }
        case 'com.atproto.server.createSession': {
          const { identifier, password } = input();
          const account = byDid(String(identifier)) ?? accounts.get(String(identifier));
          if (!account || account.appPassword !== password) {
            return send(res, 401, { error: 'AuthenticationRequired', message: 'Invalid identifier or password' });
          }
          return send(res, 200, session(account));
        }
        case 'com.atproto.server.refreshSession': {
          stand.refreshes += 1;
          const entry = bearer(req, 'refresh');
          const account = entry && byDid(entry.did);
          if (!entry || !account) return send(res, 400, { error: 'ExpiredToken', message: 'Token has been revoked' });
          live.delete(entry.value);
          return send(res, 200, session(account));
        }
        case 'com.atproto.server.deleteSession': {
          const entry = bearer(req, 'refresh');
          if (entry) live.delete(entry.value);
          return send(res, 200, {});
        }
        case 'app.bsky.actor.searchActorsTypeahead': {
          // Bluesky's public people search, with no sign-in: the stand-in's accounts whose handle or name starts with the letters.
          const q = (url.searchParams.get('q') ?? '').toLowerCase();
          const limit = Number(url.searchParams.get('limit') ?? 10);
          const actors = [...accounts.values()]
            .filter((a) => q && (a.handle.toLowerCase().startsWith(q) || a.name.toLowerCase().startsWith(q)))
            .slice(0, limit)
            .map((a) => ({ did: a.did, handle: a.handle, displayName: a.name }));
          return send(res, 200, { actors });
        }
        case 'app.bsky.actor.getProfile': {
          // A pass that is sent must still work, as at Bluesky; a read with none is the public one.
          if (req.headers.authorization && !bearer(req, 'access')) return send(res, 400, { error: 'ExpiredToken', message: 'Token has expired' });
          const account = byDid(url.searchParams.get('actor') ?? '');
          return account ? send(res, 200, { did: account.did, handle: account.handle, displayName: account.name, ...(account.avatar ? { avatar: account.avatar } : {}) }) : send(res, 400, { error: 'InvalidRequest', message: 'Profile not found' });
        }
        case 'com.atproto.repo.uploadBlob': {
          if (!bearer(req, 'access')) return send(res, 400, { error: 'ExpiredToken', message: 'Token has expired' });
          if (failingUploads.n > 0) {
            failingUploads.n -= 1;
            return failingUploads.status === 429
              ? send(res, 429, { error: 'RateLimitExceeded', message: 'Rate Limit Exceeded' }, { 'ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600), 'retry-after': '600' })
              : send(res, failingUploads.status, { error: failingUploads.status >= 500 ? 'UpstreamFailure' : 'InvalidRequest', message: 'upload failed' });
          }
          stand.uploads += 1;
          const link = `bafkrei${stand.uploads}`;
          stand.blobs.set(link, { size: raw.length, mimeType: String(req.headers['content-type'] ?? '') });
          return send(res, 200, { blob: { $type: 'blob', ref: { $link: link }, mimeType: req.headers['content-type'], size: raw.length } });
        }
        case 'com.atproto.repo.createRecord': {
          stand.creates += 1;
          const step = script.shift() ?? 'ok';
          const entry = bearer(req, 'access');
          if (step === 'expired' || !entry) return send(res, 400, { error: 'ExpiredToken', message: 'Token has expired' });
          if (step === 'limited') {
            return send(res, 429, { error: 'RateLimitExceeded', message: 'Rate Limit Exceeded' }, { 'ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600), 'retry-after': '600' });
          }
          if (step === 'refused') return send(res, 400, { error: 'InvalidRequest', message: 'Record/text must not be longer than 300 graphemes' });
          if (step === 'blob_gone') return send(res, 400, { error: 'BlobNotFound', message: 'Could not find blob: bafkrei' });
          if (step === 'takedown') return send(res, 401, { error: 'AccountTakedown', message: 'Account has been taken down' });
          if (step === 'error_unsent') return send(res, 502, { error: 'UpstreamFailure', message: 'Upstream Failure' });
          const { repo, rkey, record } = input();
          // Images are checked when the post names them, as Bluesky does: 4 at most, each an image of at most
          // 2,000,000 bytes with a description, and each an upload the server still keeps. The first two refusals'
          // exact words are not read from Bluesky (its documentation does not give them); `BlobNotFound` is, from
          // its published server code.
          const embed = (record as { embed?: { $type?: string; images?: Array<{ alt?: unknown; image?: { ref?: { $link?: string } } }> } } | undefined)?.embed;
          if (embed?.$type === 'app.bsky.embed.images') {
            const images = Array.isArray(embed.images) ? embed.images : [];
            if (images.length === 0 || images.length > 4) return send(res, 400, { error: 'InvalidRequest', message: 'Invalid app.bsky.feed.post record: Record/embed/images must not have more than 4 elements' });
            for (const image of images) {
              if (typeof image.alt !== 'string') return send(res, 400, { error: 'InvalidRequest', message: 'Invalid app.bsky.feed.post record: Record/embed/images/0 must have the property "alt"' });
              const blob = stand.blobs.get(image.image?.ref?.$link ?? '');
              if (!blob) return send(res, 400, { error: 'BlobNotFound', message: `Could not find blob: ${image.image?.ref?.$link ?? ''}` });
              if (blob.size > 2_000_000 || !blob.mimeType.startsWith('image/')) return send(res, 400, { error: 'InvalidRequest', message: 'This file is too large or not an image' });
            }
          }
          // A key already used answers a plain server error and stores nothing, as the published server code does.
          if (stand.recordsOf(String(repo), String(rkey)) > 0) return send(res, 500, { error: 'InternalServerError', message: 'Internal Server Error' });
          stand.records.push({ did: String(repo), rkey: String(rkey), record: record as Record<string, unknown> });
          if (step === 'lost_reply') return void req.socket.destroy();
          return send(res, 200, { uri: `at://${String(repo)}/app.bsky.feed.post/${String(rkey)}`, cid: recordCid(record as Record<string, unknown>), validationStatus: 'valid' });
        }
        case 'com.atproto.repo.deleteRecord': {
          if (!bearer(req, 'access')) return send(res, 400, { error: 'ExpiredToken', message: 'Token has expired' });
          const { repo, rkey, swapRecord } = input();
          const at = stand.records.findIndex((r) => r.did === String(repo) && r.rkey === String(rkey));
          const record = stand.records[at];
          if (swapRecord !== undefined && (!record || swapRecord !== recordCid(record.record))) {
            return send(res, 400, { error: 'InvalidSwap', message: 'Record changed' });
          }
          if (at >= 0) stand.records.splice(at, 1);
          return send(res, 200, {});
        }
        case 'com.atproto.repo.listRecords': {
          if (failingReads > 0) {
            failingReads -= 1;
            return send(res, 503, { error: 'ServiceUnavailable', message: 'try later' });
          }
          // As the published server code does: newest key first, 100 at most, and the cursor is the last key returned.
          const did = url.searchParams.get('repo') ?? '';
          // An account this server does not hold: refused, as the real server refuses it.
          if (!byDid(did)) return send(res, 400, { error: 'InvalidRequest', message: `Could not find repo: ${did}` });
          const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 100);
          const cursor = url.searchParams.get('cursor');
          const all = stand.records.filter((r) => r.did === did && (cursor === null || r.rkey < cursor)).sort((a, b) => (a.rkey < b.rkey ? 1 : -1));
          const page = all.slice(0, limit);
          return send(res, 200, {
            records: page.map((r) => ({ uri: `at://${did}/app.bsky.feed.post/${r.rkey}`, cid: recordCid(r.record), value: r.record })),
            ...(page.length > 0 ? { cursor: page.at(-1)!.rkey } : {}),
          });
        }
        case 'com.atproto.repo.getRecord': {
          if (failingReads > 0) {
            failingReads -= 1;
            return send(res, 503, { error: 'ServiceUnavailable', message: 'try later' });
          }
          const did = url.searchParams.get('repo') ?? '';
          const rkey = url.searchParams.get('rkey') ?? '';
          const record = stand.records.find((r) => r.did === did && r.rkey === rkey);
          return record
            ? send(res, 200, { uri: `at://${did}/app.bsky.feed.post/${rkey}`, cid: recordCid(record.record), value: record.record })
            : send(res, 400, { error: 'RecordNotFound', message: `Could not locate record: at://${did}/app.bsky.feed.post/${rkey}` });
        }
        default:
          return send(res, 404, { error: 'MethodNotImplemented', message: 'no such call' });
      }
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stand.pageUrl = `${stand.url}/page`;
  return stand;
}
