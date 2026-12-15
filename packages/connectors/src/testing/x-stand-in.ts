import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { xLinks, xLinkSpans, xWeightedLength } from '../x/count.js';

/**
 * A stand-in for X, for tests and local demos, in the shapes read from docs.x.com on 25 Nov 2026: the OAuth 2.0
 * sign-in page with PKCE (Allow and Cancel, to press by hand), the token exchange with single-use refresh tokens
 * and one live grant per person, revoke, `/2/users/me`, creating and deleting a post, and an account's newest posts.
 *
 * It answers the way X does where that matters to Builtiz: a post's text comes back with every link replaced by a
 * t.co link and `&`, `<`, `>` escaped; a new post can take a moment to show in the list (`listLagMs`); every
 * paid call is written in a billing ledger ($0.015 a post, $0.20 with a link, $0.005 a post read). It keeps a
 * ledger of every post it stored, so a test counts what "X" really has; `GET /ledger` answers it to another
 * process. It is never used in production.
 */

/** What the next create call does. */
export type XCreateStep =
  | 'ok'
  /** Stored, but the connection is cut before the reply. */
  | 'lost_reply'
  /** 503, and nothing stored. */
  | 'error_unsent'
  /** 401: the access token was revoked. */
  | 'revoked'
  /** 429, with `x-rate-limit-reset`. */
  | 'limited'
  /** 400: X refuses the request. */
  | 'refused'
  /** 403: the account is suspended. */
  | 'suspended'
  /** 402 `CreditsDepleted`: Builtiz's X app has no credit. */
  | 'credits'
  /** 403: X's anti-spam protection on the posting account. */
  | 'spam'
  /** 403: an @mention a self-serve app may not make. */
  | 'mention'
  /** 429 `usage-capped`: the app's cap for the period. */
  | 'capped'
  /** 403 duplicate content, for words posted on the account longer ago than any post Builtiz reads. */
  | 'duplicate'
  /** 400 "Your media IDs are invalid.": X's one answer for an upload it will not post (gone, too large, not ready). */
  | 'media_invalid';

const STEPS: readonly XCreateStep[] = ['ok', 'lost_reply', 'error_unsent', 'revoked', 'limited', 'refused', 'suspended', 'credits', 'spam', 'mention', 'capped', 'duplicate', 'media_invalid'];

/** An upload X holds: `POST /2/media/upload`, alt text by `POST /2/media/metadata`, named by a post's `media.media_ids`. */
export interface XStandInMedia {
  id: string;
  owner: string;
  category: string;
  contentType: string;
  bytes: number;
  /** A GIF is processed after it arrives (`processing_info`); a photo is ready at once. */
  state: 'pending' | 'in_progress' | 'succeeded' | 'failed';
  readyAt: number;
  altText?: string;
  /** The post that uses it: X takes an upload in one post only. */
  postId?: string;
}

export interface XPerson {
  id: string;
  username: string;
  name: string;
  /** `None`, `Basic`, `Premium` or `PremiumPlus`, as `subscription_type` answers. */
  subscription: string;
}

export interface XStoredPost {
  id: string;
  authorId: string;
  text: string;
  createdAt: Date;
  /** The uploads the post names, in order. */
  mediaIds?: string[];
  /** Listed with its media link but without `attachments`, as X does for media it withholds. */
  attachmentsHidden?: boolean;
}

export interface XStandIn {
  url: string;
  clientId: string;
  clientSecret: string;
  /** Every post stored, in order. */
  posts: XStoredPost[];
  /** How many create calls, token refreshes and posts read arrived. */
  creates: number;
  refreshes: number;
  reads: number;
  /** What X would have billed, in dollars. */
  billed(): number;
  addPerson(id: string, username: string, name: string, subscription?: string): XPerson;
  /** Who is signed in to "X" in the browser: the sign-in page answers for them. */
  signInAs(id: string): void;
  /** Scripts the next create calls; any call past the script succeeds. */
  next(...steps: XCreateStep[]): void;
  /** Every access token stops working; a refresh still works. */
  expirePasses(): void;
  /** Every sign-in stops working for good, as when the person removes Builtiz in X's settings. */
  revokeAll(): void;
  /** Whether this person has a live sign-in for the app (X keeps one per person). */
  hasGrant(id: string): boolean;
  /** Answers the sign-in page at once, as if Allow was pressed (tests); off for a person pressing it by hand. */
  autoAllow: boolean;
  /** The next sign-in grants reading only, as an app whose posting scope was not given. */
  denyPostingOnce(): void;
  /** How long a new post takes to show in an account's list. */
  listLagMs: number;
  /** The next read of an account's posts answers 503, as X does when it is down. */
  failNextRead: boolean;
  /** Posts by an author, or by an author with these exact words. */
  postsOf(authorId: string, text?: string): number;
  /** Adds a post straight into an account, as if the person posted it on X themselves. */
  postByHand(authorId: string, text: string, at?: Date, mediaIds?: string[]): XStoredPost;
  /** Uploads by id. */
  media: Map<string, XStandInMedia>;
  /** Uploads X stored, and `POST /2/media/metadata` calls ($0.005 each). */
  uploads: number;
  metadataCalls: number;
  /** How long a GIF stays in processing, in milliseconds (default 300). */
  processingMs: number;
  /** The next this many GIFs fail in processing. */
  failProcessing: number;
  /** The next `count` uploads answer `status` and store nothing. */
  failUploads(count: number, status: number): void;
  /** The next `count` reads of an upload's state (`command=STATUS`) answer `status`. */
  failStatusReads(count: number, status: number): void;
  /** The next `count` alt-text calls (`POST /2/media/metadata`) answer `status` and set nothing. */
  failMetadata(count: number, status: number): void;
  /**
   * Whether X writes a media link (`https://t.co/…`) after the words of a post with media when it lists it. Not
   * stated in X's v2 pages; on by default, so the read-back is tested against it.
   */
  mediaLinkInText: boolean;
  close(): Promise<void>;
}

const ALL_SCOPES = 'tweet.read tweet.write users.read offline.access media.write';
const ACCESS_SECONDS = 7200;
const CODE_SECONDS = 30;

const html = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** How X writes a post's text back: links as t.co, and `&`, `<`, `>` escaped. */
const asX = (text: string) => {
  let shown = text.normalize('NFC');
  // From the last link back, so each is replaced where it stands (an email may hold the same domain earlier).
  for (const { start, end } of xLinkSpans(shown).reverse()) shown = `${shown.slice(0, start)}https://t.co/${randomBytes(6).toString('hex')}${shown.slice(end)}`;
  return shown.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
};

export async function startXStandIn(options: { port?: number; clientId?: string; clientSecret?: string } = {}): Promise<XStandIn> {
  const people = new Map<string, XPerson>();
  const codes = new Map<string, { id: string; redirectUri: string; scope: string; challenge: string; method: string; at: number }>();
  const access = new Map<string, { id: string; scope: string; expiresAt: number }>();
  const refreshTokens = new Map<string, { id: string; scope: string }>();
  const script: XCreateStep[] = [];
  let current: string | undefined;
  let denyPosting = false;
  let idCounter = 1_990_000_000_000_000_000n;
  let cost = 0;
  const uploadFaults: number[] = [];
  const statusFaults: number[] = [];
  const metadataFaults: number[] = [];
  let mediaCounter = 1_870_000_000_000_000_000n;

  const stand: XStandIn = {
    url: '',
    clientId: options.clientId ?? 'x-stand-in-client',
    clientSecret: options.clientSecret ?? 'x-stand-in-secret',
    posts: [],
    creates: 0,
    refreshes: 0,
    reads: 0,
    billed: () => Math.round(cost * 1000) / 1000,
    autoAllow: true,
    listLagMs: 0,
    failNextRead: false,
    addPerson(id, username, name, subscription = 'None') {
      const person = { id, username, name, subscription };
      people.set(id, person);
      current ??= id;
      return person;
    },
    signInAs: (id) => void (current = id),
    next: (...steps) => void script.push(...steps),
    expirePasses: () => {
      for (const token of access.values()) token.expiresAt = 0;
    },
    revokeAll: () => {
      access.clear();
      refreshTokens.clear();
    },
    hasGrant: (id) => [...refreshTokens.values()].some((held) => held.id === id),
    denyPostingOnce: () => void (denyPosting = true),
    postsOf: (authorId, text) => stand.posts.filter((post) => post.authorId === authorId && (text === undefined || post.text === text)).length,
    media: new Map(),
    uploads: 0,
    metadataCalls: 0,
    processingMs: 300,
    failProcessing: 0,
    mediaLinkInText: true,
    failUploads: (count, status) => void uploadFaults.push(...Array.from({ length: count }, () => status)),
    failStatusReads: (count, status) => void statusFaults.push(...Array.from({ length: count }, () => status)),
    failMetadata: (count, status) => void metadataFaults.push(...Array.from({ length: count }, () => status)),
    postByHand(authorId, text, at = new Date(), mediaIds) {
      idCounter += 1n;
      const post: XStoredPost = { id: String(idCounter), authorId, text, createdAt: at, ...(mediaIds && mediaIds.length > 0 ? { mediaIds } : {}) };
      stand.posts.push(post);
      return post;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
    const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    res.writeHead(status, { 'content-type': typeof value === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'content-length': body.length, ...headers });
    res.end(body);
  };
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(302, { location: to, 'content-length': 0 });
    res.end();
  };
  const read = (req: IncomingMessage) =>
    new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  const problem = (res: ServerResponse, status: number, title: string, detail: string, type: string, headers: Record<string, string> = {}) =>
    send(res, status, { title, detail, type: type ? `https://api.x.com/2/problems/${type}` : '' }, headers);
  /** The person a request's token names: undefined for an unknown or ended token. */
  const bearer = (req: IncomingMessage) => {
    const token = access.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    return token && token.expiresAt > Date.now() ? token : undefined;
  };
  const unauthorized = (res: ServerResponse) => problem(res, 401, 'Unauthorized', 'Unauthorized', 'about:blank');
  const back = (redirectUri: string, params: Record<string, string>) => {
    const to = new URL(redirectUri);
    for (const [name, value] of Object.entries(params)) to.searchParams.set(name, value);
    return to.toString();
  };
  const grant = (id: string, redirectUri: string, scope: string, challenge: string, method: string) => {
    const code = randomBytes(16).toString('base64url');
    codes.set(code, { id, redirectUri, scope, challenge, method, at: Date.now() });
    return code;
  };
  const clientOk = (req: IncomingMessage) => req.headers.authorization === `Basic ${Buffer.from(`${stand.clientId}:${stand.clientSecret}`).toString('base64')}`;
  /** A fresh pair for a person. X keeps one live grant per person per app: every earlier token of theirs ends. */
  const issue = (id: string, scope: string, keepOthers = false) => {
    if (!keepOthers) {
      for (const [token, held] of access) if (held.id === id) access.delete(token);
      for (const [token, held] of refreshTokens) if (held.id === id) refreshTokens.delete(token);
    }
    const accessToken = randomBytes(24).toString('base64url');
    access.set(accessToken, { id, scope, expiresAt: Date.now() + ACCESS_SECONDS * 1000 });
    const answer: Record<string, unknown> = { token_type: 'bearer', access_token: accessToken, expires_in: ACCESS_SECONDS, scope };
    if (scope.split(' ').includes('offline.access')) {
      const refreshToken = randomBytes(24).toString('base64url');
      refreshTokens.set(refreshToken, { id, scope });
      answer.refresh_token = refreshToken;
    }
    return answer;
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const raw = req.method === 'POST' ? await read(req) : Buffer.alloc(0);

      if (url.pathname === '/ledger') return send(res, 200, { posts: stand.posts, creates: stand.creates, reads: stand.reads, billed: stand.billed() });
      // Controls, for a test or a person trying the demo from another process.
      if (url.pathname === '/control/next' && req.method === 'POST') {
        const step = url.searchParams.get('step') as XCreateStep | null;
        if (!step || !STEPS.includes(step)) return send(res, 400, { message: 'unknown step' });
        stand.next(step);
        return send(res, 200, { next: step });
      }
      if (url.pathname === '/control/revoke' && req.method === 'POST') {
        stand.revokeAll();
        return send(res, 200, { revoked: true });
      }

      if (url.pathname === '/i/oauth2/authorize' && req.method === 'GET') {
        const q = url.searchParams;
        const redirectUri = q.get('redirect_uri') ?? '';
        const state = q.get('state') ?? '';
        const challenge = q.get('code_challenge') ?? '';
        const method = q.get('code_challenge_method') ?? '';
        if (q.get('client_id') !== stand.clientId || !redirectUri || q.get('response_type') !== 'code') return send(res, 400, '<p>Something went wrong. You weren’t able to give access to the App.</p>');
        if (!/^https?:\/\/(127\.0\.0\.1|\[::1\]|[a-z0-9.-]+\.[a-z]{2,})(:\d+)?\//i.test(redirectUri) || /^https?:\/\/localhost/i.test(redirectUri)) return send(res, 400, '<p>Callback URL not approved for this client application.</p>');
        if (!challenge || (method !== 'S256' && method !== 'plain') || state.length > 500) return send(res, 400, '<p>Something went wrong. You weren’t able to give access to the App.</p>');
        const scope = (q.get('scope') ?? '').split(' ').filter(Boolean).join(' ');
        if (stand.autoAllow && current) {
          const allowed = denyPosting ? scope.replace(/\btweet\.write\b ?/, '').trim() : scope;
          denyPosting = false;
          return redirect(res, back(redirectUri, { code: grant(current, redirectUri, allowed, challenge, method), state }));
        }
        const choices = [...people.values()].map((p) => `<label><input type="radio" name="id" value="${html(p.id)}"${p.id === current ? ' checked' : ''}> ${html(p.name)} @${html(p.username)}</label><br>`).join('');
        return send(
          res,
          200,
          `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in X: authorize</title></head><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>Stand-in X</h1><p>Builtiz wants to access your X account.</p>
<form method="post" action="/i/oauth2/authorize/answer">
<input type="hidden" name="redirect_uri" value="${html(redirectUri)}"><input type="hidden" name="state" value="${html(state)}"><input type="hidden" name="scope" value="${html(scope)}"><input type="hidden" name="challenge" value="${html(challenge)}"><input type="hidden" name="method" value="${html(method)}">
<fieldset><legend>Signed in as</legend>${choices}</fieldset>
<p>It will be able to: read posts, create posts, read your profile, stay connected, upload media.</p>
<button name="answer" value="allow">Authorize app</button> <button name="answer" value="cancel">Cancel</button>
</form></body></html>`,
        );
      }
      if (url.pathname === '/i/oauth2/authorize/answer' && req.method === 'POST') {
        const form = new URLSearchParams(raw.toString('utf8'));
        const redirectUri = form.get('redirect_uri') ?? '';
        const state = form.get('state') ?? '';
        if (form.get('answer') !== 'allow') return redirect(res, back(redirectUri, { error: 'access_denied', state }));
        const id = form.get('id') ?? current ?? '';
        return redirect(res, back(redirectUri, { code: grant(id, redirectUri, form.get('scope') ?? '', form.get('challenge') ?? '', form.get('method') ?? ''), state }));
      }
      if (url.pathname === '/2/oauth2/token' && req.method === 'POST') {
        if (!clientOk(req)) return send(res, 401, { error: 'invalid_client', error_description: 'Missing valid authorization header' });
        const form = new URLSearchParams(raw.toString('utf8'));
        if (form.get('grant_type') === 'authorization_code') {
          const code = codes.get(form.get('code') ?? '');
          codes.delete(form.get('code') ?? '');
          if (!code || code.redirectUri !== form.get('redirect_uri') || Date.now() - code.at > CODE_SECONDS * 1000) {
            return send(res, 400, { error: 'invalid_request', error_description: 'Value passed for the authorization code was invalid.' });
          }
          const verifier = form.get('code_verifier') ?? '';
          const made = code.method === 'S256' ? createHash('sha256').update(verifier).digest('base64url') : verifier;
          if (made !== code.challenge) return send(res, 400, { error: 'invalid_request', error_description: 'Value passed for the code verifier did not match the code challenge.' });
          return send(res, 200, issue(code.id, code.scope));
        }
        if (form.get('grant_type') === 'refresh_token') {
          stand.refreshes += 1;
          const token = form.get('refresh_token') ?? '';
          const held = refreshTokens.get(token);
          // Single use: the one sent stops working, used or not.
          refreshTokens.delete(token);
          if (!held) return send(res, 400, { error: 'invalid_grant', error_description: 'Value passed for the token was invalid.' });
          return send(res, 200, issue(held.id, held.scope, true));
        }
        return send(res, 400, { error: 'unsupported_grant_type', error_description: 'The grant type is not supported.' });
      }
      if (url.pathname === '/2/oauth2/revoke' && req.method === 'POST') {
        if (!clientOk(req)) return send(res, 401, { error: 'invalid_client', error_description: 'Missing valid authorization header' });
        const token = new URLSearchParams(raw.toString('utf8')).get('token') ?? '';
        const held = access.get(token) ?? refreshTokens.get(token);
        // Revoking ends that person's grant to this app, both tokens; other people's stay.
        if (held) {
          for (const [other, grant] of access) if (grant.id === held.id) access.delete(other);
          for (const [other, grant] of refreshTokens) if (grant.id === held.id) refreshTokens.delete(other);
        }
        return send(res, 200, { revoked: true });
      }
      if (url.pathname === '/2/users/me' && req.method === 'GET') {
        const token = bearer(req);
        if (!token) return unauthorized(res);
        const person = people.get(token.id)!;
        const data: Record<string, unknown> = { id: person.id, name: person.name, username: person.username };
        const fields = (url.searchParams.get('user.fields') ?? '').split(',');
        if (fields.includes('profile_image_url')) data.profile_image_url = `https://pbs.twimg.example/${person.id}_normal.jpg`;
        if (fields.includes('subscription_type')) data.subscription_type = person.subscription;
        return send(res, 200, { data });
      }
      if (url.pathname === '/2/media/upload' && req.method === 'POST') {
        const token = bearer(req);
        if (!token) return unauthorized(res);
        if (!token.scope.split(' ').some((scope) => scope === 'media.write' || scope === 'media')) return problem(res, 403, 'Forbidden', 'You are not permitted to perform this action.', 'about:blank');
        const fault = uploadFaults.shift();
        if (fault === 429) return problem(res, 429, 'Too Many Requests', 'Too Many Requests', 'rate-limit-exceeded', { 'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900) });
        if (fault) return problem(res, fault, fault >= 500 ? 'Service Unavailable' : 'Invalid Request', 'One or more parameters to your request was invalid.', fault >= 500 ? 'about:blank' : 'invalid-request');
        const fields = formFields(raw, req.headers['content-type'] ?? '');
        const file = fields.media;
        const category = fields.media_category?.bytes.toString('utf8') ?? '';
        if (!file || file.bytes.length === 0 || !['tweet_image', 'tweet_gif'].includes(category)) return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        if (file.bytes.length > 5_000_000) return problem(res, 400, 'Invalid Request', 'File size exceeds 5242880 bytes.', 'invalid-request');
        const head = file.bytes.subarray(0, 4).toString('latin1');
        const contentType = head.startsWith('\xff\xd8') ? 'image/jpeg' : head === '\x89PNG' ? 'image/png' : head.startsWith('GIF8') ? 'image/gif' : '';
        if (!contentType) return problem(res, 400, 'Invalid Request', 'Unsupported media type.', 'invalid-request');
        mediaCounter += 1n;
        const id = String(mediaCounter);
        const gif = category === 'tweet_gif';
        const fails = gif && stand.failProcessing > 0;
        if (fails) stand.failProcessing -= 1;
        stand.uploads += 1;
        stand.media.set(id, { id, owner: token.id, category, contentType, bytes: file.bytes.length, state: gif ? (fails ? 'failed' : 'pending') : 'succeeded', readyAt: gif ? Date.now() + stand.processingMs : 0 });
        const data: Record<string, unknown> = { id, media_key: `3_${id}`, size: file.bytes.length, expires_after_secs: 86_400 };
        if (gif) data.processing_info = { state: 'pending', check_after_secs: 1 };
        return send(res, 200, { data });
      }
      if (url.pathname === '/2/media/upload' && req.method === 'GET') {
        const token = bearer(req);
        if (!token) return unauthorized(res);
        const statusFault = statusFaults.shift();
        if (statusFault !== undefined) return problem(res, statusFault, 'Service Error', 'The stand-in answered as told.', 'stand-in');
        const one = stand.media.get(url.searchParams.get('media_id') ?? '');
        if (url.searchParams.get('command') !== 'STATUS' || !one || one.owner !== token.id) return problem(res, 404, 'Not Found Error', 'Could not find the resource.', 'resource-not-found');
        const state = one.state === 'failed' ? 'failed' : Date.now() >= one.readyAt ? 'succeeded' : 'in_progress';
        const info: Record<string, unknown> = { state };
        if (state === 'in_progress') info.check_after_secs = 1;
        if (state === 'failed') info.error = { code: 1, name: 'InvalidMedia', message: 'Unsupported video format' };
        return send(res, 200, { data: { id: one.id, media_key: `3_${one.id}`, processing_info: info } });
      }
      if (url.pathname === '/2/media/metadata' && req.method === 'POST') {
        stand.metadataCalls += 1;
        cost += 0.005;
        const token = bearer(req);
        if (!token) return unauthorized(res);
        const metadataFault = metadataFaults.shift();
        if (metadataFault !== undefined) return problem(res, metadataFault, 'Service Error', 'The stand-in answered as told.', 'stand-in');
        let body: { id?: unknown; metadata?: { alt_text?: { text?: unknown } } };
        try {
          body = JSON.parse(raw.toString('utf8')) as typeof body;
        } catch {
          return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        }
        const one = stand.media.get(String(body.id ?? ''));
        const alt = body.metadata?.alt_text?.text;
        if (!one || one.owner !== token.id || typeof alt !== 'string' || alt.length > 1000) return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        one.altText = alt;
        return send(res, 200, { data: { id: one.id, associated_metadata: { alt_text: { text: alt } } } });
      }
      if (url.pathname === '/2/tweets' && req.method === 'POST') {
        stand.creates += 1;
        const step = script.shift() ?? 'ok';
        const token = bearer(req);
        if (step === 'revoked' || !token) return unauthorized(res);
        if (!token.scope.split(' ').includes('tweet.write')) return problem(res, 403, 'Forbidden', 'You are not permitted to perform this action.', 'about:blank');
        if (step === 'credits') return send(res, 402, { account_id: '1', title: 'CreditsDepleted', detail: 'Your enrolled account [1] does not have any credits to fulfill this request.', type: '' });
        if (step === 'duplicate') return problem(res, 403, 'Forbidden', 'You are not allowed to create a Tweet with duplicate content.', 'about:blank');
        if (step === 'capped') return problem(res, 429, 'UsageCapExceeded', 'Usage cap exceeded: Monthly product cap', 'usage-capped');
        if (step === 'limited') return problem(res, 429, 'Too Many Requests', 'Too Many Requests', 'rate-limit-exceeded', { 'x-rate-limit-limit': '100', 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900) });
        if (step === 'error_unsent') return problem(res, 503, 'Service Unavailable', 'Service Unavailable', 'about:blank');
        if (step === 'suspended') return problem(res, 403, 'Forbidden', 'Your account is suspended and is not permitted to access this feature.', 'about:blank');
        if (step === 'spam') return problem(res, 403, 'Forbidden', 'You are not permitted to perform this action.', 'about:blank');
        if (step === 'mention') return problem(res, 403, 'Forbidden', 'Creating posts with @mentions is not allowed for your access package. In replies to conversations you are part of, you may only @mention users who are already participants in the thread.', 'about:blank');
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        } catch {
          return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        }
        const unknown = Object.keys(body).filter((key) => !['text', 'media', 'reply', 'reply_settings', 'for_super_followers_only'].includes(key));
        // `text` may be left out of a post with media.
        if (step === 'refused' || (typeof body.text !== 'string' && !(body.text === undefined && body.media !== undefined)) || unknown.length > 0) return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        const text = typeof body.text === 'string' ? body.text : '';
        const person = people.get(token.id)!;
        // `media.media_ids`: 1 to 20 uploads of this person, ready, used in no other post; a GIF goes alone. X's answer
        // for a wrong one is its generic "Your media IDs are invalid." (seen for unknown, too large and still processing).
        let mediaIds: string[] = [];
        if (body.media !== undefined) {
          const ids = (body.media as { media_ids?: unknown }).media_ids;
          const invalid = () => send(res, 400, { errors: [{ parameters: { 'media.media_ids': ids }, message: 'Your media IDs are invalid.' }], title: 'Invalid Request', detail: 'One or more parameters to your request was invalid.', type: 'https://api.x.com/2/problems/invalid-request' });
          if (step === 'media_invalid') return invalid();
          if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 || !ids.every((id) => typeof id === 'string')) return invalid();
          const held = ids.map((id) => stand.media.get(id as string));
          const ready = (one: XStandInMedia | undefined) => one && one.owner === token.id && !one.postId && (one.category !== 'tweet_gif' || (one.state !== 'failed' && Date.now() >= one.readyAt));
          if (!held.every(ready)) return invalid();
          if (held.some((one) => one!.category === 'tweet_gif') && held.length > 1) return invalid();
          mediaIds = ids as string[];
        }
        if (text === '' && mediaIds.length === 0) return problem(res, 400, 'Invalid Request', 'One or more parameters to your request was invalid.', 'invalid-request');
        if (person.subscription === 'None' && xWeightedLength(text) > 280) return problem(res, 400, 'Invalid Request', 'Your Tweet text is too long. For more information on how X counts characters, see https://docs.x.com/fundamentals/counting-characters.', 'invalid-request');
        if (text !== '' && stand.posts.some((post) => post.authorId === token.id && post.text === text && Date.now() - post.createdAt.getTime() < 86_400_000)) {
          return problem(res, 403, 'Forbidden', 'You are not allowed to create a Tweet with duplicate content.', 'about:blank');
        }
        const post = stand.postByHand(token.id, text, new Date(), mediaIds);
        for (const id of mediaIds) stand.media.get(id)!.postId = post.id;
        // A post with images billed as one with a link: X's price for it is not read yet, and Builtiz counts it so.
        cost += xLinks(text).length > 0 || mediaIds.length > 0 ? 0.2 : 0.015;
        if (step === 'lost_reply') return void req.socket.destroy();
        return send(res, 201, { data: { id: post.id, text: asX(text), edit_history_tweet_ids: [post.id] } });
      }
      const listing = /^\/2\/users\/([0-9]+)\/tweets$/.exec(url.pathname);
      if (listing && req.method === 'GET') {
        const token = bearer(req);
        if (!token) return unauthorized(res);
        if (stand.failNextRead) {
          stand.failNextRead = false;
          return problem(res, 503, 'Service Unavailable', 'Service Unavailable', 'about:blank');
        }
        const max = Math.min(Math.max(Number(url.searchParams.get('max_results') ?? 10), 5), 100);
        const start = url.searchParams.get('start_time');
        const after = start ? new Date(start).getTime() : 0;
        const skip = Number(url.searchParams.get('pagination_token') ?? 0);
        const shown = stand.posts
          .filter((post) => post.authorId === listing[1] && post.createdAt.getTime() >= after && post.createdAt.getTime() <= Date.now() - stand.listLagMs)
          .reverse();
        const page = shown.slice(skip, skip + max);
        stand.reads += page.length;
        cost += page.length * 0.005;
        const meta: Record<string, unknown> = { result_count: page.length };
        if (skip + max < shown.length) meta.next_token = String(skip + max);
        if (page.length === 0) return send(res, 200, { meta });
        const withAttachments = (url.searchParams.get('tweet.fields') ?? '').split(',').includes('attachments');
        const listed = (post: XStoredPost) => {
          const media = post.mediaIds ?? [];
          const shownText = media.length > 0 && stand.mediaLinkInText ? `${asX(post.text)}${post.text === '' ? '' : ' '}https://t.co/${randomBytes(5).toString('hex')}` : asX(post.text);
          return { id: post.id, text: shownText, created_at: post.createdAt.toISOString(), edit_history_tweet_ids: [post.id], ...(withAttachments && media.length > 0 && !post.attachmentsHidden ? { attachments: { media_keys: media.map((id) => `3_${id}`) } } : {}) };
        };
        return send(res, 200, { data: page.map(listed), meta });
      }
      const deleting = /^\/2\/tweets\/([0-9]+)$/.exec(url.pathname);
      if (deleting && req.method === 'DELETE') {
        const token = bearer(req);
        if (!token) return unauthorized(res);
        const at = stand.posts.findIndex((post) => post.id === deleting[1] && post.authorId === token.id);
        if (at >= 0) stand.posts.splice(at, 1);
        cost += 0.01;
        return send(res, 200, { data: { deleted: at >= 0 } });
      }
      return problem(res, 404, 'Not Found Error', 'Could not find the resource.', 'resource-not-found');
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}

/** The fields of a `multipart/form-data` body, by name. */
function formFields(body: Buffer, contentType: string): Record<string, { bytes: Buffer; contentType: string }> {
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
