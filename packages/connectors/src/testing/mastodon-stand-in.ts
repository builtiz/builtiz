import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { countMastodon } from '../mastodon/rules.js';

/**
 * A stand-in for Mastodon, for tests and local demos, in the shapes read from Mastodon's documentation and source
 * code on 25 and 27 Nov 2026. One process stands in for every server: server `host` lives under `/s/<host>`, and
 * the connector is pointed at it with `standInUrl`. It keeps a ledger of every post it stored, so a test counts
 * what "Mastodon" really has; `GET /ledger` answers the same ledger to a test in another process. It is never used
 * in production.
 *
 * What it does as Mastodon does: WebFinger (a server may name another host for its accounts), app registration (5
 * in 10 minutes from one address), the sign-in page with PKCE (from 4.3; an older server ignores it), tokens that
 * never end, `verify_credentials`, the instance's limit, posting with `Idempotency-Key` kept one hour per account,
 * the count (links 23, a mention by its `@name`), the account's posts newest first as HTML, a post's source, delete,
 * and revoke. A server named `big.example` takes 1,000 characters, any other 500; `old.example` runs 4.2 (no PKCE,
 * no `/.well-known/oauth-authorization-server`); `down.example` never answers. The name `nobody` has no account.
 *
 * Faults, scripted with `next` for the following create calls: `lost_reply` (stored, then the connection is cut),
 * `error_after` (stored, then 500), `error_unsent` (500, nothing stored), `limited` (429 with Mastodon's
 * `X-RateLimit-Reset`), `unavailable` (503, nothing stored), `refused` (422), `disabled` (403, the login is
 * disabled), `expired` (401 until the sign-in is next checked with `verify_credentials`: not something Mastodon does
 * on its own, but the shared suite's "the pass ended"), `media_gone` (every upload no post uses is deleted first, as the
 * server's daily clean-up does). Uploads (`POST /api/v2/media`, `write:media`): a GIF answers 202 and is ready after
 * two asks (a real server may instead make a moving GIF a video within the upload and answer 200); `failUploads`
 * scripts failed uploads.
 */

export type MastodonCreateStep = 'ok' | 'lost_reply' | 'error_after' | 'error_unsent' | 'limited' | 'unavailable' | 'refused' | 'disabled' | 'expired' | 'media_gone';
const STEPS: readonly MastodonCreateStep[] = ['ok', 'lost_reply', 'error_after', 'error_unsent', 'limited', 'unavailable', 'refused', 'disabled', 'expired', 'media_gone'];

export interface MastodonStandInPost {
  id: string;
  host: string;
  accountId: string;
  text: string;
  /** The `Idempotency-Key` it came with. */
  key: string | null;
  at: Date;
  deleted: boolean;
  /** The uploads it holds, in order. */
  mediaIds: string[];
}

/** One upload (`POST /api/v2/media`): an image the account sent, with its description. */
export interface MastodonStandInMedia {
  id: string;
  accountId: string;
  description: string;
  contentType: string;
  bytes: number;
  /** The post it is attached to; null while no post uses it. */
  statusId: string | null;
  /** Polls left, including the final 200 with a URL. A 206 must never make a GIF attachable. */
  processing: number;
}

export interface MastodonStandIn {
  url: string;
  /** Registrations per server. */
  registrations: Map<string, number>;
  /** Every post stored, in order, deleted ones too. */
  posts: MastodonStandInPost[];
  /** How many create calls arrived. */
  creates: number;
  /** How many `verify_credentials` calls arrived. */
  verifies: number;
  /** The server's clock, moved by `advance`: the one-hour memory of `Idempotency-Key` reads it. */
  now(): Date;
  advance(ms: number): void;
  next(...steps: MastodonCreateStep[]): void;
  /** Sets a server's limit (the default is 500; `big.example` 1,000). */
  setLimit(host: string, max: number): void;
  /** Who is signed in on a server's page in the browser; with `autoAllow` the page answers at once for them. */
  signInAs(host: string, username: string): void;
  autoAllow: boolean;
  /** While true, reading an account's posts answers 503: a server that cannot be read just now. */
  readsDown: boolean;
  /** Reading an account's posts answers only after this long: a slow server. */
  readDelayMs: number;
  /** How many reads of an account's posts have arrived, counted before any wait. */
  reads: number;
  /** Every token of a server stops working, as when the person removes Builtiz in their settings. */
  revokeAll(host?: string): void;
  /** The account is waiting for approval: `verify_credentials` answers 403. */
  pending(host: string, username: string): void;
  /** Forgets registrations, so a test starts below the 5-in-10-minutes limit. */
  forgetRegistrations(): void;
  /** Takes a scope away from every sign-in, as one made before Builtiz asked for it (`write:media`). */
  dropScope(scope: string): void;
  /** Every upload, attached or not, by id. */
  media: Map<string, MastodonStandInMedia>;
  /** How many uploads arrived (accepted or not). */
  uploads: number;
  /** The next `count` uploads answer this status and keep nothing. */
  failUploads(count: number, status: number): void;
  /** Deletes every upload no post uses, as the server's daily clean-up does. */
  forgetUploads(): void;
  /** Forgets every `Idempotency-Key`, as a server whose store of them was emptied (a restart). */
  forgetKeys(): void;
  /** A server before 4.3: a create naming an upload it does not hold posts without it, with no error. */
  before43: boolean;
  /** Live posts of one account (`host`, `username`), with these words when given. */
  postsOf(host: string, username: string, text?: string): number;
  close(): Promise<void>;
}

const HOUR = 3_600_000;
const SCOPES = new Set(['read', 'write', 'read:accounts', 'read:statuses', 'write:statuses', 'write:media', 'profile']);

const html = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A post's words as Mastodon shows them: HTML, links as anchors with hidden parts, a mention by its `@name`. */
export function mastodonContent(text: string): string {
  const paragraphs = text.trim().split(/\n{2,}/);
  const line = (part: string) =>
    html(part)
      .replace(/https?:\/\/[^\s<>&]+/g, (link) => {
        const [, scheme, rest] = /^(https?:\/\/)(.*)$/.exec(link)!;
        return `<a href="${link}" rel="nofollow noopener" target="_blank"><span class="invisible">${scheme}</span><span class="ellipsis">${rest!.slice(0, 30)}</span><span class="invisible">${rest!.slice(30)}</span></a>`;
      })
      .replace(/(^|[^\w/])@([a-z0-9_]+)@([\w.-]+\w)/gi, (_m, before: string, name: string, host: string) => `${before}<span class="h-card"><a href="https://${host}/@${name}" class="u-url mention">@<span>${name}</span></a></span>`)
      .replace(/\n/g, '<br />');
  return paragraphs.map((part) => `<p>${line(part)}</p>`).join('');
}

const read = (request: IncomingMessage): Promise<Record<string, string>> =>
  new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (part: string) => (body += part));
    request.on('end', () => {
      try {
        if (!body) return resolve({});
        if ((request.headers['content-type'] ?? '').includes('json')) return resolve(JSON.parse(body) as Record<string, string>);
        resolve(Object.fromEntries(new URLSearchParams(body)));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });

const readRaw = (request: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => resolve(Buffer.concat(parts)));
    request.on('error', reject);
  });

/** The fields of a `multipart/form-data` body, by name: each one's bytes and its own content type. */
function multipart(body: Buffer, contentType: string): Record<string, { bytes: Buffer; contentType: string }> {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const fields: Record<string, { bytes: Buffer; contentType: string }> = {};
  if (!boundary) return fields;
  const mark = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let at = body.indexOf(mark);
  while (at !== -1) {
    const start = at + mark.length;
    const next = body.indexOf(mark, start);
    if (next === -1) break;
    const part = body.subarray(start + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    if (split !== -1) {
      const head = part.subarray(0, split).toString('utf8');
      const name = /name="([^"]+)"/.exec(head)?.[1];
      if (name) fields[name] = { bytes: part.subarray(split + 4), contentType: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? 'text/plain' };
    }
    at = next;
  }
  return fields;
}

const json = (response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(value));
};

interface Account {
  id: string;
  host: string;
  username: string;
  displayName: string;
  pending: boolean;
}

/** Starts the stand-in on this machine. `port` 0 takes any free port. */
export async function startMastodonStandIn(options: { port?: number } = {}): Promise<MastodonStandIn> {
  const apps = new Map<string, { host: string; secret: string; redirectUris: string[]; scopes: Set<string> }>();
  const codes = new Map<string, { host: string; accountId: string; clientId: string; challenge: string; redirectUri: string; scope: string }>();
  const tokens = new Map<string, { host: string; accountId: string; clientId: string; scope: Set<string> }>();
  const accounts = new Map<string, Account>();
  const limits = new Map<string, number>([['big.example', 1000]]);
  const signedIn = new Map<string, string>();
  const keys = new Map<string, { postId: string; at: number }>();
  const registerTimes = new Map<string, number[]>();
  const script: MastodonCreateStep[] = [];
  let expired = false;
  const uploadFaults: number[] = [];
  let skew = 0;
  let counter = 113_000_000_000_000_000n;
  const nextId = () => String((counter += 1n));

  const accountOf = (host: string, username: string): Account => {
    const key = `${host}/${username.toLowerCase()}`;
    let account = accounts.get(key);
    if (!account) {
      account = { id: nextId(), host, username, displayName: username[0]!.toUpperCase() + username.slice(1), pending: false };
      accounts.set(key, account);
    }
    return account;
  };
  const byId = (id: string) => [...accounts.values()].find((account) => account.id === id);
  const version = (host: string) => (host === 'old.example' ? '4.2.10' : '4.5.0');
  const maxOf = (host: string) => limits.get(host) ?? 500;
  /**
   * Accounts of `alias.example` live on `ap.alias.example`, as a server may say through WebFinger; accounts of
   * `moved.example` live on another host altogether, `social.moved-host.example`.
   */
  const serverHost = (domain: string) => (domain === 'alias.example' ? 'ap.alias.example' : domain === 'moved.example' ? 'social.moved-host.example' : domain);

  const statusOf = (post: MastodonStandInPost, withText = false) => {
    const account = byId(post.accountId)!;
    return {
      id: post.id,
      created_at: post.at.toISOString(),
      url: `https://${post.host}/@${account.username}/${post.id}`,
      uri: `https://${post.host}/users/${account.username}/statuses/${post.id}`,
      content: mastodonContent(post.text),
      visibility: 'public',
      application: { name: 'Builtiz', website: 'https://builtiz.com' },
      account: { id: account.id, username: account.username, acct: account.username },
      card: null,
      media_attachments: post.mediaIds.map((id) => {
        const one = stand.media.get(id)!;
        return { id, type: one.contentType === 'image/gif' ? 'gifv' : 'image', url: `https://${post.host}/system/media/${id}`, description: one.description || null };
      }),
      ...(withText ? { text: post.text } : {}),
    };
  };

  const stand: MastodonStandIn = {
    url: '',
    registrations: new Map(),
    posts: [],
    creates: 0,
    verifies: 0,
    autoAllow: false,
    readsDown: false,
    readDelayMs: 0,
    reads: 0,
    now: () => new Date(Date.now() + skew),
    advance: (ms) => void (skew += ms),
    next: (...steps) => void script.push(...steps),
    setLimit: (host, max) => void limits.set(host, max),
    signInAs: (host, username) => void signedIn.set(host, username),
    revokeAll: (host) => {
      for (const [token, value] of tokens) if (!host || value.host === host) tokens.delete(token);
    },
    forgetRegistrations: () => {
      registerTimes.clear();
      stand.registrations.clear();
    },
    pending: (host, username) => void (accountOf(host, username).pending = true),
    dropScope: (scope) => {
      for (const value of tokens.values()) value.scope.delete(scope);
    },
    media: new Map(),
    uploads: 0,
    failUploads: (count, status) => void uploadFaults.push(...Array.from({ length: count }, () => status)),
    forgetUploads: () => {
      for (const [id, one] of stand.media) if (!one.statusId) stand.media.delete(id);
    },
    forgetKeys: () => keys.clear(),
    before43: false,
    postsOf: (host, username, text) => {
      const account = accountOf(host, username);
      return stand.posts.filter((post) => post.accountId === account.id && !post.deleted && (text === undefined || post.text === text)).length;
    },
    close: async () => undefined,
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://stand-in');
      if (request.method === 'GET' && url.pathname === '/ledger') return json(response, 200, { creates: stand.creates, posts: stand.posts });
      if (request.method === 'POST' && url.pathname === '/next') {
        const step = url.searchParams.get('step') as MastodonCreateStep;
        if (!STEPS.includes(step)) return json(response, 400, { error: 'unknown step' });
        script.push(step);
        return json(response, 200, {});
      }
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] !== 's' || !parts[1]) return json(response, 404, { error: 'Record not found' });
      const host = parts[1];
      const path = `/${parts.slice(2).join('/')}`;
      const self = `${stand.url}/s/${host}`;
      if (host === 'down.example') return; // never answers
      const now = stand.now().getTime();

      if (request.method === 'GET' && path === '/.well-known/webfinger') {
        const resource = url.searchParams.get('resource') ?? '';
        const match = /^acct:([^@]+)@(.+)$/.exec(resource);
        if (!match || match[2] !== host || match[1] === 'nobody') return json(response, 404, { error: 'Record not found' });
        const at = serverHost(host);
        const account = accountOf(at, match[1]!);
        if (!signedIn.has(at)) signedIn.set(at, account.username);
        return json(response, 200, {
          subject: `acct:${account.username}@${host}`,
          aliases: [`https://${at}/@${account.username}`],
          links: [
            { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: `https://${at}/@${account.username}` },
            { rel: 'self', type: 'application/activity+json', href: `https://${at}/users/${account.username}` },
          ],
        });
      }
      if (request.method === 'GET' && path === '/api/v2/instance') {
        return json(response, 200, {
          domain: host === 'ap.alias.example' ? 'alias.example' : host,
          version: version(host),
          configuration: { statuses: { max_characters: maxOf(host), max_media_attachments: 4, characters_reserved_per_url: 23 } },
        });
      }
      if (request.method === 'GET' && path === '/.well-known/oauth-authorization-server') {
        if (version(host).startsWith('4.2')) return json(response, 404, { error: 'Not found' });
        return json(response, 200, { issuer: `https://${host}/`, code_challenge_methods_supported: ['S256'] });
      }
      if (request.method === 'POST' && path === '/api/v1/apps') {
        const ip = request.socket.remoteAddress ?? '';
        const recent = (registerTimes.get(ip) ?? []).filter((at) => at > now - 10 * 60_000);
        if (recent.length >= 5) return json(response, 429, { error: 'Too many requests' }, { 'x-ratelimit-reset': new Date(recent[0]! + 10 * 60_000).toISOString() });
        const body = await read(request);
        const redirectUris = String(body.redirect_uris ?? '').split(/\s+/).filter(Boolean);
        if (redirectUris.length === 0 || redirectUris.some((uri) => !/^[a-z][a-z0-9+.-]*:/i.test(uri))) return json(response, 422, { error: 'Validation failed: Redirect URI must be an absolute URI.' });
        const scopes = new Set(String(body.scopes ?? 'read').split(/\s+/));
        if ([...scopes].some((scope) => !SCOPES.has(scope) || (scope === 'profile' && version(host).startsWith('4.2')))) return json(response, 422, { error: 'Validation failed: Scopes are invalid' });
        registerTimes.set(ip, [...recent, now]);
        stand.registrations.set(host, (stand.registrations.get(host) ?? 0) + 1);
        const clientId = randomBytes(16).toString('base64url');
        const secret = randomBytes(24).toString('base64url');
        apps.set(clientId, { host, secret, redirectUris, scopes });
        return json(response, 200, { id: nextId(), name: body.client_name, website: body.website ?? null, scopes: [...scopes], redirect_uris: redirectUris, client_id: clientId, client_secret: secret });
      }
      if (request.method === 'GET' && (path === '/oauth/authorize' || path === '/oauth/authorize/allow')) {
        const clientId = url.searchParams.get('client_id') ?? '';
        const app = apps.get(clientId);
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        const scope = url.searchParams.get('scope') ?? 'read';
        if (!app || app.host !== host || !app.redirectUris.includes(redirectUri)) return json(response, 400, { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client.' });
        if (scope.split(/\s+/).some((wanted) => !app.scopes.has(wanted))) return json(response, 400, { error: 'invalid_scope' });
        const back = (values: Record<string, string>) => {
          const to = new URL(redirectUri);
          for (const [name, value] of Object.entries({ ...values, state })) to.searchParams.set(name, value);
          return to.toString();
        };
        const username = url.searchParams.get('username') ?? signedIn.get(host) ?? 'someone';
        if (path === '/oauth/authorize/allow' || stand.autoAllow) {
          const code = randomBytes(24).toString('base64url');
          // An older server ignores the challenge.
          const challenge = version(host).startsWith('4.2') ? '' : (url.searchParams.get('code_challenge') ?? '');
          codes.set(code, { host, accountId: accountOf(host, username).id, clientId, challenge, redirectUri, scope });
          response.writeHead(302, { location: back({ code }) });
          return response.end();
        }
        const allow = new URL(`${self}/oauth/authorize/allow`);
        for (const [name, value] of url.searchParams) allow.searchParams.set(name, value);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return response.end(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize Builtiz on ${html(host)}</title>` +
            `<body style="font:16px system-ui;margin:40px;max-width:32rem"><p>${html(host)} (a stand-in Mastodon)</p><h1>Authorization required</h1>` +
            `<p><strong>Builtiz</strong> would like to access your account. It is a third-party application.</p><p>Scopes: ${html(scope)}</p>` +
            `<form action="${html(`${self}/oauth/authorize/allow`)}" method="get">` +
            [...allow.searchParams].map(([name, value]) => `<input type="hidden" name="${html(name)}" value="${html(value)}">`).join('') +
            `<label>Signed in as @<input name="username" value="${html(username)}" autocomplete="off"></label><p><button type="submit">Authorize</button> ` +
            `<a href="${html(back({ error: 'access_denied', error_description: 'The resource owner or authorization server denied the request.' }))}">Deny</a></p></form></body>`,
        );
      }
      if (request.method === 'POST' && path === '/oauth/token') {
        const body = await read(request);
        const grant = codes.get(body.code ?? '');
        codes.delete(body.code ?? '');
        const app = apps.get(body.client_id ?? '');
        const verified = !grant?.challenge || createHash('sha256').update(body.code_verifier ?? '').digest('base64url') === grant.challenge;
        if (!grant || !app || app.secret !== body.client_secret || grant.clientId !== body.client_id || grant.host !== host || grant.redirectUri !== body.redirect_uri || !verified) {
          return json(response, 400, { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.' });
        }
        const token = randomBytes(32).toString('base64url');
        tokens.set(token, { host, accountId: grant.accountId, clientId: grant.clientId, scope: new Set(grant.scope.split(/\s+/)) });
        return json(response, 200, { access_token: token, token_type: 'Bearer', scope: grant.scope, created_at: Math.floor(now / 1000) });
      }
      if (request.method === 'POST' && path === '/oauth/revoke') {
        const body = await read(request);
        const app = apps.get(body.client_id ?? '');
        if (!app || app.secret !== body.client_secret) return json(response, 403, { error: 'unauthorized_client' });
        const held = tokens.get(body.token ?? '');
        if (held && held.clientId === body.client_id) tokens.delete(body.token!);
        return json(response, 200, {});
      }

      const token = tokens.get((request.headers.authorization ?? '').replace(/^Bearer /, ''));
      const who = token && token.host === host ? byId(token.accountId) : undefined;
      const invalid = () => json(response, 401, { error: 'The access token is invalid' });
      const outside = () => json(response, 403, { error: 'This action is outside the authorized scopes' });
      const has = (scope: string) => token!.scope.has(scope) || token!.scope.has(scope.split(':')[0]!);

      if (request.method === 'GET' && path === '/api/v1/accounts/verify_credentials') {
        stand.verifies += 1;
        if (!who) return invalid();
        if (!has('read:accounts') && !token!.scope.has('profile')) return outside();
        if (who.pending) return json(response, 403, { error: 'Your login is currently pending approval' });
        expired = false;
        return json(response, 200, {
          id: who.id,
          username: who.username,
          acct: who.username,
          display_name: who.displayName,
          url: `https://${host}/@${who.username}`,
          avatar: `https://${host}/avatars/original/missing.png`,
          bot: false,
          source: { privacy: 'public', sensitive: false, language: null, note: '' },
        });
      }
      if (request.method === 'POST' && path === '/api/v2/media') {
        stand.uploads += 1;
        if (!who) return invalid();
        if (!has('write:media')) return outside();
        const fault = uploadFaults.shift();
        if (fault) return json(response, fault, { error: fault === 429 ? 'Too many requests' : 'Error processing thumbnail for uploaded media' });
        const form = multipart(await readRaw(request), String(request.headers['content-type'] ?? ''));
        const file = form.file;
        if (!file || !/^image\/(jpeg|png|gif|webp)$/.test(file.contentType)) return json(response, 422, { error: 'File type of uploaded media could not be verified' });
        if (file.bytes.length >= 16 * 1024 * 1024) return json(response, 422, { error: 'Validation failed: File file size must be less than 16 MB' });
        const description = form.description?.bytes.toString('utf8') ?? '';
        if (description.length > 10_000) return json(response, 422, { error: 'Validation failed: Description is too long (maximum is 10000 characters)' });
        const gif = file.contentType === 'image/gif';
        const one: MastodonStandInMedia = { id: nextId(), accountId: who.id, description, contentType: file.contentType, bytes: file.bytes.length, statusId: null, processing: gif ? 3 : 0 };
        stand.media.set(one.id, one);
        return json(response, gif ? 202 : 200, { id: one.id, type: gif ? 'gifv' : 'image', url: gif ? null : `https://${host}/system/media/${one.id}`, description: description || null });
      }
      const mediaOne = /^\/api\/v1\/media\/([^/]+)$/.exec(path);
      if (request.method === 'GET' && mediaOne) {
        if (!who) return invalid();
        if (!has('write:media')) return outside();
        const one = stand.media.get(mediaOne[1]!);
        if (!one || one.accountId !== who.id || one.statusId) return json(response, 404, { error: 'Record not found' });
        if (one.processing > 0) one.processing -= 1;
        if (one.processing > 0) {
          return json(response, 206, { id: one.id, type: 'gifv', url: null });
        }
        return json(response, 200, { id: one.id, type: one.contentType === 'image/gif' ? 'gifv' : 'image', url: `https://${host}/system/media/${one.id}` });
      }
      if (request.method === 'POST' && path === '/api/v1/statuses') {
        stand.creates += 1;
        const step = script.shift() ?? 'ok';
        if (!who) return invalid();
        if (!has('write:statuses')) return outside();
        if (step === 'expired') expired = true;
        if (expired) return invalid();
        if (step === 'disabled') return json(response, 403, { error: 'Your login is currently disabled' });
        if (step === 'limited') {
          return json(response, 429, { error: 'Too many requests' }, { 'x-ratelimit-limit': '300', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': new Date(now + 10 * 60_000).toISOString() });
        }
        if (step === 'error_unsent') return json(response, 500, { error: 'We\'re sorry, but something went wrong on our end.' });
        if (step === 'unavailable') return json(response, 503, { error: 'Service Unavailable' });
        const body = await read(request);
        const key = (request.headers['idempotency-key'] as string | undefined) ?? null;
        const remembered = key ? keys.get(`${who.id}:${key}`) : undefined;
        if (remembered && remembered.at > now - HOUR) {
          const first = stand.posts.find((post) => post.id === remembered.postId)!;
          return json(response, 200, statusOf(first));
        }
        const text = String(body.status ?? '');
        if (step === 'media_gone') stand.forgetUploads();
        // The images, after the key and before anything is stored, as Mastodon's `validate_media!` checks them.
        const named: unknown = (body as Record<string, unknown>).media_ids;
        const asked = Array.isArray(named) ? named.map(String) : [];
        if (asked.length > 4) return json(response, 422, { error: 'Cannot attach more than 4 files' });
        const missing = asked.filter((id) => { const one = stand.media.get(id); return !one || one.accountId !== who.id || one.statusId !== null; });
        // Before 4.3 (`where(status_id: nil)` and nothing more), an upload it does not hold is left out without a word.
        const wanted = stand.before43 ? asked.filter((id) => !missing.includes(id)) : asked;
        if (missing.length > 0 && !stand.before43) return json(response, 422, { error: `Media ${missing.join(', ')} not found or already attached to another post` });
        if (wanted.some((id) => stand.media.get(id)!.processing > 0)) return json(response, 422, { error: 'Cannot attach files that have not finished processing. Try again in a moment!' });
        if (step === 'refused') return json(response, 422, { error: 'Validation failed: Text can\'t be blank' });
        if (text.trim() === '' && wanted.length === 0) return json(response, 422, { error: 'Validation failed: Text can\'t be blank' });
        if (countMastodon(text) > maxOf(host)) return json(response, 422, { error: `Validation failed: Text character limit of ${maxOf(host)} exceeded` });
        // Mastodon keeps a mention of someone on its own server as `@name` (ProcessMentionsService): the source differs.
        const kept = text.replace(/(^|[^\p{L}\p{N}_/])@([a-z0-9_]+(?:[.-]+[a-z0-9_]+)*)@([a-z0-9.-]+)/giu, (whole, before: string, name: string, server: string) =>
          server.toLowerCase() === host ? `${before}@${name}` : whole,
        );
        const post: MastodonStandInPost = { id: nextId(), host, accountId: who.id, text: kept, key, at: new Date(now), deleted: false, mediaIds: wanted };
        for (const id of wanted) stand.media.get(id)!.statusId = post.id;
        stand.posts.push(post);
        if (key) keys.set(`${who.id}:${key}`, { postId: post.id, at: now });
        if (step === 'lost_reply') return void request.socket.destroy();
        if (step === 'error_after') return json(response, 500, { error: 'We\'re sorry, but something went wrong on our end.' });
        return json(response, 200, statusOf(post));
      }
      const statuses = /^\/api\/v1\/accounts\/([^/]+)\/statuses$/.exec(path);
      if (request.method === 'GET' && statuses) {
        stand.reads += 1;
        if (stand.readsDown) return json(response, 503, { error: 'Service Unavailable' });
        if (stand.readDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, stand.readDelayMs));
        if (request.headers.authorization && !who) return invalid();
        if (who && !has('read:statuses')) return outside();
        const owner = byId(statuses[1]!);
        if (!owner || owner.host !== host) return json(response, 404, { error: 'Record not found' });
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 20) || 20, 40);
        const maxId = url.searchParams.get('max_id');
        const list = stand.posts
          .filter((post) => post.accountId === owner.id && !post.deleted && (!maxId || BigInt(post.id) < BigInt(maxId)))
          .reverse()
          .slice(0, limit);
        return json(response, 200, list.map((post) => statusOf(post)));
      }
      const source = /^\/api\/v1\/statuses\/([^/]+)\/source$/.exec(path);
      if (request.method === 'GET' && source) {
        if (!who) return invalid();
        if (!has('read:statuses')) return outside();
        const post = stand.posts.find((one) => one.id === source[1] && !one.deleted && one.accountId === who.id);
        if (!post) return json(response, 404, { error: 'Record not found' });
        return json(response, 200, { id: post.id, text: post.text, spoiler_text: '' });
      }
      const one = /^\/api\/v1\/statuses\/([^/]+)$/.exec(path);
      if (request.method === 'DELETE' && one) {
        if (!who) return invalid();
        if (!has('write:statuses')) return outside();
        const post = stand.posts.find((each) => each.id === one[1] && !each.deleted && each.accountId === who.id);
        if (!post) return json(response, 404, { error: 'Record not found' });
        post.deleted = true;
        return json(response, 200, statusOf(post, true));
      }
      return json(response, 404, { error: 'Record not found' });
    })().catch(() => {
      if (!response.headersSent) json(response, 500, { error: 'stand-in failed' });
      else response.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  stand.url = `http://127.0.0.1:${port}`;
  stand.close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return stand;
}
