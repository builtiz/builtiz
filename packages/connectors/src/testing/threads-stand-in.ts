import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for Threads, for tests and local demos: its sign-in page (with Allow and Cancel, to press by
 * hand), the code and token exchanges, the renewal, `debug_token`, the person's profile, the container and the
 * publish, the container's status and the person's posts, in the shapes read from Meta's Threads pages on 25 Nov
 * 2026. It keeps a ledger of every post it published, so a test counts what "Threads" really has; `GET /ledger`
 * answers the same ledger to a test in another process. It is never used in production.
 *
 * What Meta does not document is a switch here, so Builtiz is tested against each answer: a second publish of one
 * container (refused, or a second post), and the codes of a refused publish.
 */

/** What the next publish call does. */
export type ThreadsPublishStep =
  | 'ok'
  /** Published, but the connection is cut before the reply. */
  | 'lost_reply'
  /** A server error, and nothing published. */
  | 'error_unsent'
  /** Code 190: the person removed Builtiz, or the sign-in was ended. */
  | 'revoked'
  /** Code 190, subcode 463: the token ran out. A renewal still works (it ended in the wait before the publish). */
  | 'expired'
  /** Code 4: too many calls, or the 250 posts of the last 24 hours. */
  | 'limited'
  /** Code 4, and from now on a container's status read answers a limit too (`statusLimited`), until a test turns it off. */
  | 'limited_reads_too'
  /** Published, and still answered with code 4. Not seen from real Threads; the engine's rules assume it can happen. */
  | 'stored_limited'
  /** Published, and still answered "not ready" (9007), a run-out token (190, 463) or a blocked profile (368). Not seen from real Threads. */
  | 'stored_unready'
  | 'stored_expired'
  | 'stored_takedown'
  /** Code 100: refused for a reason Builtiz does not name. */
  | 'refused'
  /** Code 368: the profile is blocked from posting. */
  | 'takedown';

/** What the next container create does. `error`: made, then its status turns ERROR. */
export type ThreadsContainerStep = 'ok' | 'error' | 'revoked' | 'expired' | 'limited' | 'error_unsent';

export interface ThreadsPerson {
  id: string;
  username: string;
  name: string;
  /** A private profile: a renewal does not move the end of its permission. */
  private: boolean;
}

export interface ThreadsContainer {
  id: string;
  userId: string;
  text: string;
  status: 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';
  errorMessage?: string;
  readyAt: number;
  /** When it was made: a publish sooner than `publishableAfterMs` after this is not found yet. */
  createdAt: number;
  mediaType: 'TEXT' | 'IMAGE' | 'CAROUSEL';
  /** An image container's address and description, as sent. */
  imageUrl?: string;
  altText?: string;
  /** A carousel item: never published on its own. */
  carouselItem?: boolean;
  /** A carousel's items, in order. */
  children?: string[];
  /** An image container waits for its fetch; until it ends the container is IN_PROGRESS. */
  fetching?: boolean;
}

/** One fetch of an image address the stand-in made, as Meta's fetcher would. */
export interface ThreadsImageFetch {
  url: string;
  status: number | 'failed';
  contentType: string | null;
  bytes: number;
  at: number;
}

export interface ThreadsPost {
  id: string;
  userId: string;
  containerId: string;
  text: string;
  permalink: string;
  at: number;
  /** As Threads lists it: TEXT_POST, IMAGE or CAROUSEL_ALBUM. */
  mediaType: 'TEXT_POST' | 'IMAGE' | 'CAROUSEL_ALBUM';
  /** The description of each image, in order (empty for a text post). */
  images: string[];
}

export interface ThreadsStandIn {
  url: string;
  appId: string;
  appSecret: string;
  posts: ThreadsPost[];
  containers: Map<string, ThreadsContainer>;
  /** Publish calls that arrived, container creates, renewals and status reads. */
  creates: number;
  containerCreates: number;
  refreshes: number;
  statusReads: number;
  /** How long a new container stays IN_PROGRESS before it is FINISHED. */
  containerReadyMs: number;
  /** A container published sooner than this after it was made is "not found" yet, as real Threads answered 29 Nov 2026. */
  publishableAfterMs: number;
  /** What a second publish of one container does. Not documented by Meta: Builtiz is tested against both. */
  secondPublish: 'refuse' | 'duplicate';
  /** Tokens handed out from now on were issued this long ago (to try the renewal, which needs a day-old token). */
  tokenAgeMs: number;
  /** `debug_token` answers a server error, so a token's facts cannot be read. */
  debugTokenDown: boolean;
  /** `debug_token` reads, but names no end of the permission (`data_access_expires_at` 0). */
  noGrantEnd: boolean;
  /** The next renewal answers this refusal instead (a limit is 400 with code 4), whatever its token. */
  nextRefresh: { status: number; code: number } | undefined;
  /** A container's status read answers a server error. */
  statusDown: boolean;
  /** A container's status read answers a limit (code 4), as the publish may at the same moment. */
  statusLimited: boolean;
  /** `debug_token` answers 200 with an error inside, and no facts. */
  invalidDebug: boolean;
  /** Every image address fetched, in order. */
  fetches: ThreadsImageFetch[];
  /** How long each image fetch waits before it is made (a slow fetcher). */
  fetchDelayMs: number;
  /** A carousel whose items are not all FINISHED yet is refused (not documented by Meta; tested both ways). */
  childrenMustBeFinished: boolean;
  /** Refusals and a failed container's `error_message` repeat the image's address, as Meta's own words may. */
  echoAddress: boolean;
  addPerson(id: string, username: string, name: string, options?: { private?: boolean }): ThreadsPerson;
  /** Who is signed in to "Threads" in the browser: the sign-in page answers for them. */
  signInAs(id: string): void;
  /** Answers the sign-in page at once, as if Allow was pressed (tests); off for a person pressing it by hand. */
  autoAllow: boolean;
  /** The next sign-in leaves publishing unticked. */
  denyPublishingOnce(): void;
  /** Scripts the next publish calls; any call past the script succeeds. */
  next(...steps: ThreadsPublishStep[]): void;
  /** Scripts the next container creates. */
  nextContainer(...steps: ThreadsContainerStep[]): void;
  /** Every token handed out so far is refused at the publish as run out; a renewal still works. */
  expirePasses(): void;
  /** Every token handed out stops working, and none can be renewed. */
  revokeAll(): void;
  /** Posts of a person, by container or by words. */
  postsOf(userId: string, match?: { containerId?: string; text?: string }): number;
  /** A post that is on Threads without Builtiz having sent it. */
  postedByHand(userId: string, text: string): ThreadsPost;
  close(): Promise<void>;
}

const DAY = 86_400_000;
const LONG_LIVED_SECONDS = 5_184_000;
const PERMISSION_DAYS = 90;
const ALL_SCOPES = ['threads_basic', 'threads_content_publish'];

/** A refusal of the stand-in's sign-in page, as a whole page with a title and a language. */
const refusalPage = (words: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stand-in Threads: refused</title></head><body><p>${words}</p></body></html>`;

const html = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

interface Token {
  userId: string;
  scopes: string[];
  issuedAt: number;
  expiresAt: number;
  /** The end of the person's permission, which a renewal moves only for a public profile. */
  grantEndsAt: number;
  longLived: boolean;
  /** Refused at the publish as run out, but still renewable (`expirePasses`). */
  ranOut: boolean;
}

export async function startThreadsStandIn(options: { port?: number; appId?: string; appSecret?: string } = {}): Promise<ThreadsStandIn> {
  const people = new Map<string, ThreadsPerson>();
  const codes = new Map<string, { userId: string; redirectUri: string; scopes: string[]; at: number }>();
  const tokens = new Map<string, Token>();
  const publishScript: ThreadsPublishStep[] = [];
  const containerScript: ThreadsContainerStep[] = [];
  let current: string | undefined;
  let denyPublishing = false;
  let counter = 18_000_000_000_000_000n;

  const nextId = () => String((counter += 1n));
  const shortcode = () => randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 11);

  const stand: ThreadsStandIn = {
    url: '',
    appId: options.appId ?? '1234567890',
    appSecret: options.appSecret ?? 'stand-in-secret',
    posts: [],
    containers: new Map(),
    creates: 0,
    containerCreates: 0,
    refreshes: 0,
    statusReads: 0,
    containerReadyMs: 0,
    publishableAfterMs: 0,
    secondPublish: 'refuse',
    tokenAgeMs: 0,
    debugTokenDown: false,
    noGrantEnd: false,
    nextRefresh: undefined,
    statusDown: false,
    statusLimited: false,
    invalidDebug: false,
    fetches: [],
    fetchDelayMs: 0,
    childrenMustBeFinished: false,
    echoAddress: false,
    autoAllow: true,
    addPerson(id, username, name, extra = {}) {
      const person = { id, username, name, private: extra.private === true };
      people.set(id, person);
      current ??= id;
      return person;
    },
    signInAs: (id) => void (current = id),
    denyPublishingOnce: () => void (denyPublishing = true),
    next: (...steps) => void publishScript.push(...steps),
    nextContainer: (...steps) => void containerScript.push(...steps),
    expirePasses: () => {
      for (const token of tokens.values()) token.ranOut = true;
    },
    revokeAll: () => tokens.clear(),
    postsOf: (userId, match = {}) =>
      stand.posts.filter((p) => p.userId === userId && (match.containerId === undefined || p.containerId === match.containerId) && (match.text === undefined || p.text === match.text)).length,
    postedByHand(userId, text) {
      const person = people.get(userId)!;
      const post: ThreadsPost = { id: nextId(), userId, containerId: `by-hand-${stand.posts.length}`, text, permalink: `https://www.threads.com/@${person.username}/post/${shortcode()}`, at: Date.now(), mediaType: 'TEXT_POST', images: [] };
      stand.posts.push(post);
      return post;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: ServerResponse, status: number, value: unknown) => {
    const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    res.writeHead(status, { 'content-type': typeof value === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'content-length': body.length });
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
  /** Meta's Graph shape for a refusal. */
  const graphError = (res: ServerResponse, status: number, code: number, message: string, extra: Record<string, unknown> = {}) =>
    send(res, status, { error: { message, type: code === 190 ? 'OAuthException' : 'THApiException', code, ...extra, fbtrace_id: randomBytes(8).toString('base64url') } });
  /** The token exchange's own shape for a refusal. */
  const oauthError = (res: ServerResponse, message: string) => send(res, 400, { error_type: 'OAuthException', code: 400, error_message: message });
  const back = (redirectUri: string, params: Record<string, string>) => {
    const to = new URL(redirectUri);
    for (const [name, value] of Object.entries(params)) to.searchParams.set(name, value);
    // Threads adds `#_` after the redirect; a browser keeps it out of the request.
    return `${to.toString()}#_`;
  };
  const grant = (userId: string, redirectUri: string, scopes: string[]) => {
    const code = randomBytes(16).toString('hex');
    codes.set(code, { userId, redirectUri, scopes, at: Date.now() });
    return code;
  };
  const issue = (userId: string, scopes: string[], longLived: boolean, grantEndsAt?: number) => {
    const value = `TH${randomBytes(24).toString('base64url')}`;
    const issuedAt = Date.now() - (longLived ? stand.tokenAgeMs : 0);
    tokens.set(value, {
      userId,
      scopes,
      issuedAt,
      expiresAt: issuedAt + (longLived ? LONG_LIVED_SECONDS * 1000 : 3_600_000),
      grantEndsAt: grantEndsAt ?? issuedAt + PERMISSION_DAYS * DAY,
      longLived,
      ranOut: false,
    });
    return value;
  };
  /** The token a call carries, in its query or its form, or undefined with the refusal already sent. */
  const signedIn = (res: ServerResponse, value: string | null, forPublish = false): Token | undefined => {
    const token = value ? tokens.get(value) : undefined;
    if (!token) return void graphError(res, 400, 190, 'Error validating access token: The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.', { error_subcode: 460 });
    if (token.expiresAt <= Date.now() || token.grantEndsAt <= Date.now() || (forPublish && token.ranOut)) {
      return void graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
    }
    return token;
  };
  const statusOf = (container: ThreadsContainer): ThreadsContainer['status'] => {
    if (container.children && container.status === 'IN_PROGRESS') {
      // A carousel is ready when its items are: one that failed fails it.
      const items = container.children.map((id) => stand.containers.get(id)!);
      const states = items.map((item) => statusOf(item));
      if (states.includes('ERROR')) Object.assign(container, { status: 'ERROR', errorMessage: items.find((item) => item.status === 'ERROR')?.errorMessage ?? 'UNKNOWN' });
      else if (states.every((state) => state === 'FINISHED') && Date.now() >= container.readyAt) container.status = 'FINISHED';
      return container.status;
    }
    if (container.status === 'IN_PROGRESS' && !container.fetching && Date.now() >= container.readyAt) container.status = 'FINISHED';
    return container.status;
  };
  /**
   * Fetches an image container's address as Meta's fetcher would (Meta documents nothing of it: a plain GET, no
   * cookie), after `fetchDelayMs`. JPEG or PNG within 8 MB finishes the container; anything else fails it.
   */
  const fetchImage = (container: ThreadsContainer) => {
    container.fetching = true;
    const url = container.imageUrl!;
    const fail = (why: string) => Object.assign(container, { status: 'ERROR', errorMessage: stand.echoAddress ? `${why} ${url}` : why });
    void (async () => {
      if (stand.fetchDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, stand.fetchDelayMs));
      try {
        const answer = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'facebookexternalhit/1.1' } });
        const body = new Uint8Array(await answer.arrayBuffer());
        const contentType = answer.headers.get('content-type');
        stand.fetches.push({ url, status: answer.status, contentType, bytes: body.length, at: Date.now() });
        if (answer.status !== 200) fail('FAILED_DOWNLOADING_IMAGE');
        else if (!/^image\/(jpeg|png)$/.test(contentType ?? '')) fail('UNSUPPORTED_IMAGE_FORMAT');
        else if (body.length > 8 * 1024 * 1024) fail('IMAGE_TOO_LARGE');
      } catch {
        stand.fetches.push({ url, status: 'failed', contentType: null, bytes: 0, at: Date.now() });
        fail('FAILED_DOWNLOADING_IMAGE');
      } finally {
        container.fetching = false;
      }
    })();
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const raw = req.method === 'POST' ? await read(req) : Buffer.alloc(0);
      const form = new URLSearchParams(raw.toString('utf8'));
      const param = (name: string) => form.get(name) ?? url.searchParams.get(name);
      const path = url.pathname.replace(/^\/v1\.0/, '');

      if (url.pathname === '/ledger') return send(res, 200, { posts: stand.posts, creates: stand.creates });
      // Controls, for a test or a person trying the demo from another process.
      if (url.pathname === '/control/next' && req.method === 'POST') {
        const step = url.searchParams.get('step') as ThreadsPublishStep | null;
        if (!step || !['ok', 'lost_reply', 'error_unsent', 'revoked', 'expired', 'limited', 'stored_limited', 'refused', 'takedown'].includes(step)) return send(res, 400, { message: 'unknown step' });
        stand.next(step);
        return send(res, 200, { next: step });
      }
      if (url.pathname === '/control/revoke' && req.method === 'POST') {
        stand.revokeAll();
        return send(res, 200, { revoked: true });
      }

      // The sign-in page, on threads.com in real life.
      if (url.pathname === '/oauth/authorize' && req.method === 'GET') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        if (url.searchParams.get('client_id') !== stand.appId || !redirectUri) return send(res, 400, refusalPage('Invalid platform app.'));
        if (url.searchParams.get('response_type') !== 'code') return send(res, 400, refusalPage('Unsupported response type.'));
        const scopes = (url.searchParams.get('scope') ?? '').split(/[\s,]+/).filter(Boolean);
        if (!scopes.includes('threads_basic')) return send(res, 400, refusalPage('threads_basic is required.'));
        if (stand.autoAllow && current) {
          const allowed = denyPublishing ? scopes.filter((scope) => scope !== 'threads_content_publish') : scopes;
          denyPublishing = false;
          return redirect(res, back(redirectUri, { code: grant(current, redirectUri, allowed), state }));
        }
        const choices = [...people.values()]
          .map((p) => `<label><input type="radio" name="user" value="${html(p.id)}"${p.id === (current ?? people.keys().next().value) ? ' checked' : ''}> @${html(p.username)} (${html(p.name)})</label><br>`)
          .join('');
        return send(
          res,
          200,
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in Threads: allow</title></head><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>Stand-in Threads</h1><p>Builtiz would like to access your Threads profile.</p>
<form method="post" action="/oauth/authorize/answer">
<input type="hidden" name="redirect_uri" value="${html(redirectUri)}"><input type="hidden" name="state" value="${html(state)}"><input type="hidden" name="scope" value="${html(scopes.join(','))}">
<fieldset><legend>Signed in as</legend>${choices}</fieldset>
<p><label><input type="checkbox" name="publish" value="yes" checked> Publish posts on your behalf</label></p>
<button name="answer" value="allow">Allow</button> <button name="answer" value="cancel">Cancel</button>
</form></body></html>`,
        );
      }
      if (url.pathname === '/oauth/authorize/answer' && req.method === 'POST') {
        const redirectUri = form.get('redirect_uri') ?? '';
        const state = form.get('state') ?? '';
        if (form.get('answer') !== 'allow') {
          return redirect(res, back(redirectUri, { error: 'access_denied', error_reason: 'user_denied', error_description: 'The user denied your request', state }));
        }
        const scopes = (form.get('scope') ?? '').split(',').filter((scope) => form.get('publish') === 'yes' || scope !== 'threads_content_publish');
        return redirect(res, back(redirectUri, { code: grant(form.get('user') ?? current ?? '', redirectUri, scopes), state }));
      }

      // Code to a short-lived token.
      if (url.pathname === '/oauth/access_token' && req.method === 'POST') {
        if (form.get('client_id') !== stand.appId || form.get('client_secret') !== stand.appSecret) return oauthError(res, 'Error validating client secret.');
        const value = form.get('code') ?? '';
        const code = codes.get(value);
        codes.delete(value);
        if (!code || code.redirectUri !== form.get('redirect_uri') || Date.now() - code.at > 3_600_000) return oauthError(res, 'Matching code was not found or was already used');
        // The real answer names the person with a number too large for a JavaScript number.
        const body = `{"access_token":"${issue(code.userId, code.scopes, false)}","token_type":"bearer","user_id":${code.userId}}`;
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
        return res.end(body);
      }
      // Short-lived to long-lived.
      if (url.pathname === '/access_token' && req.method === 'GET') {
        if (url.searchParams.get('grant_type') !== 'th_exchange_token' || url.searchParams.get('client_secret') !== stand.appSecret) return graphError(res, 400, 100, 'Invalid parameter');
        const short = tokens.get(url.searchParams.get('access_token') ?? '');
        if (!short || short.longLived || short.expiresAt <= Date.now()) return graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
        tokens.delete(url.searchParams.get('access_token') ?? '');
        return send(res, 200, { access_token: issue(short.userId, short.scopes, true), token_type: 'bearer', expires_in: LONG_LIVED_SECONDS - 56 });
      }
      // A long-lived token renewed: at least a day old, not run out.
      if (url.pathname === '/refresh_access_token' && req.method === 'GET') {
        stand.refreshes += 1;
        if (stand.nextRefresh) {
          const { status, code } = stand.nextRefresh;
          stand.nextRefresh = undefined;
          return graphError(res, status, code, 'Refused by the script');
        }
        const value = url.searchParams.get('access_token') ?? '';
        const old = tokens.get(value);
        if (url.searchParams.get('grant_type') !== 'th_refresh_token') return graphError(res, 400, 100, 'Invalid parameter');
        if (!old || !old.longLived || old.expiresAt <= Date.now() || old.grantEndsAt <= Date.now()) return graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
        // Not documented how Threads refuses a token under a day old; Builtiz never asks (it checks the age itself).
        if (Date.now() - old.issuedAt < DAY) return graphError(res, 400, 190, 'Error validating access token: the token is too new to be refreshed.');
        // Meta does not say a renewal ends the old token; it stays as it was until its own end.
        const person = people.get(old.userId)!;
        const grantEndsAt = person.private ? old.grantEndsAt : Date.now() + PERMISSION_DAYS * DAY;
        const saved = stand.tokenAgeMs;
        stand.tokenAgeMs = 0;
        const fresh = issue(old.userId, old.scopes, true, grantEndsAt);
        stand.tokenAgeMs = saved;
        return send(res, 200, { access_token: fresh, token_type: 'bearer', expires_in: LONG_LIVED_SECONDS - 56 });
      }
      if (path === '/debug_token' && req.method === 'GET') {
        if (stand.debugTokenDown) return graphError(res, 500, 2, 'Service temporarily unavailable');
        if (stand.invalidDebug) return send(res, 200, { data: { is_valid: false, error: { code: 190, message: 'Invalid token' } } });
        if (url.searchParams.get('access_token') !== `TH|${stand.appId}|${stand.appSecret}`) return graphError(res, 400, 190, 'Invalid OAuth access token - Cannot parse access token');
        const token = tokens.get(url.searchParams.get('input_token') ?? '');
        if (!token) return send(res, 200, { data: { is_valid: false, scopes: [] } });
        return send(res, 200, {
          data: {
            type: 'USER',
            application: 'Builtiz',
            data_access_expires_at: stand.noGrantEnd ? 0 : Math.floor(token.grantEndsAt / 1000),
            expires_at: Math.floor(token.expiresAt / 1000),
            is_valid: token.expiresAt > Date.now(),
            issued_at: Math.floor(token.issuedAt / 1000),
            scopes: token.scopes,
            user_id: token.userId,
          },
        });
      }

      // The person's profile.
      if (path === '/me' && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        const person = people.get(token.userId)!;
        return send(res, 200, { id: person.id, username: person.username, name: person.name, threads_profile_picture_url: `https://scontent.cdninstagram.example/${person.id}.jpg` });
      }

      const publish = /^\/(\d+|me)\/threads_publish$/.exec(path);
      if (publish && req.method === 'POST') {
        stand.creates += 1;
        const step = publishScript.shift() ?? 'ok';
        if (step === 'revoked') tokens.delete(param('access_token') ?? '');
        const token = signedIn(res, param('access_token'), true);
        if (!token) return;
        if (step === 'expired') return graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
        if (!token.scopes.includes('threads_content_publish')) return graphError(res, 403, 10, 'Application does not have permission for this action');
        if (step === 'takedown') return graphError(res, 400, 368, 'The action attempted has been deemed abusive or is otherwise disallowed');
        if (step === 'limited_reads_too') stand.statusLimited = true;
        if (step === 'limited' || step === 'limited_reads_too') return graphError(res, 400, 4, 'Application request limit reached');
        if (step === 'refused') return graphError(res, 400, 100, 'Invalid parameter');
        if (step === 'error_unsent') return graphError(res, 500, 2, 'An unexpected error has occurred. Please retry your request later.', { is_transient: true });
        const container = stand.containers.get(param('creation_id') ?? '');
        // Real Threads' answer for a container it cannot find (29 Nov 2026), also for one published too soon after it was made.
        const notFound = () => graphError(res, 400, 24, 'The requested resource does not exist', { error_subcode: 4279009, error_user_msg: `The media with id ${param('creation_id') ?? ''} cannot be found.` });
        if (!container || container.userId !== token.userId) return notFound();
        if (container.carouselItem) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'A carousel item cannot be published on its own.' });
        if (Date.now() - container.createdAt < stand.publishableAfterMs) return notFound();
        const status = statusOf(container);
        if (status === 'PUBLISHED' && stand.secondPublish === 'refuse') return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'The media has already been published.' });
        if (status === 'IN_PROGRESS') return graphError(res, 400, 9007, 'Media ID is not available', { error_user_msg: 'The media is not ready for publishing, please wait for a moment' });
        if (status === 'ERROR' || status === 'EXPIRED') return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: `The media container is ${status}.` });
        const person = people.get(token.userId)!;
        const images = container.children ? container.children.map((id) => stand.containers.get(id)!.altText ?? '') : container.mediaType === 'IMAGE' ? [container.altText ?? ''] : [];
        const mediaType = container.mediaType === 'CAROUSEL' ? 'CAROUSEL_ALBUM' : container.mediaType === 'IMAGE' ? 'IMAGE' : 'TEXT_POST';
        const post: ThreadsPost = { id: nextId(), userId: token.userId, containerId: container.id, text: container.text, permalink: `https://www.threads.com/@${person.username}/post/${shortcode()}`, at: Date.now(), mediaType, images };
        stand.posts.push(post);
        container.status = 'PUBLISHED';
        if (step === 'lost_reply') return void req.socket.destroy();
        if (step === 'stored_limited') return graphError(res, 400, 4, 'Application request limit reached');
        if (step === 'stored_unready') return graphError(res, 400, 9007, 'Media ID is not available');
        if (step === 'stored_expired') return graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
        if (step === 'stored_takedown') return graphError(res, 400, 368, 'The action attempted has been deemed abusive or is otherwise disallowed');
        return send(res, 200, { id: post.id });
      }

      const create = /^\/(\d+|me)\/threads$/.exec(path);
      if (create && req.method === 'POST') {
        stand.containerCreates += 1;
        const step = containerScript.shift() ?? 'ok';
        if (step === 'revoked') tokens.delete(param('access_token') ?? '');
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        if (step === 'expired') return graphError(res, 400, 190, 'Error validating access token: Session has expired.', { error_subcode: 463 });
        if (step === 'limited') return graphError(res, 400, 4, 'Application request limit reached');
        if (step === 'error_unsent') return graphError(res, 500, 2, 'An unexpected error has occurred. Please retry your request later.', { is_transient: true });
        if (create[1] !== 'me' && create[1] !== token.userId) return graphError(res, 400, 100, 'Invalid parameter');
        if (!token.scopes.includes('threads_content_publish')) return graphError(res, 403, 10, 'Application does not have permission for this action');
        const text = param('text') ?? '';
        const mediaType = param('media_type');
        if (mediaType !== 'TEXT' && mediaType !== 'IMAGE' && mediaType !== 'CAROUSEL') return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'Only TEXT, IMAGE and CAROUSEL are supported by this stand-in.' });
        const links = new Set(text.match(/https?:\/\/[^\s]+/g) ?? []);
        if (links.size > 5) return graphError(res, 400, 100, 'THREADS_API__LINK_LIMIT_EXCEEDED', { error_user_msg: 'The post has more than 5 links.' });
        const id = nextId();
        const container: ThreadsContainer = { id, userId: token.userId, text, status: 'IN_PROGRESS', readyAt: Date.now() + stand.containerReadyMs, createdAt: Date.now(), mediaType };
        if (mediaType === 'IMAGE') {
          const imageUrl = param('image_url') ?? '';
          // "The maximum length of `alt_text` is 1,000 characters."
          const altText = param('alt_text') ?? '';
          if (!/^https?:\/\//.test(imageUrl)) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'image_url is required for an IMAGE.' });
          if (Array.from(altText).length > 1000) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: stand.echoAddress ? `alt_text is too long for ${imageUrl}` : 'alt_text is too long.' });
          Object.assign(container, { imageUrl, altText, carouselItem: param('is_carousel_item') === 'true' });
        }
        if (mediaType === 'CAROUSEL') {
          const children = (param('children') ?? '').split(',').filter(Boolean);
          const items = children.map((child) => stand.containers.get(child));
          if (children.length < 2 || children.length > 20) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'A carousel takes 2 to 20 items.' });
          if (items.some((item) => !item || !item.carouselItem || item.userId !== token.userId)) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'A child is not a carousel item.' });
          if (stand.childrenMustBeFinished && items.some((item) => statusOf(item!) !== 'FINISHED')) return graphError(res, 400, 9007, 'Media ID is not available', { error_user_msg: 'A carousel item is not ready.' });
          container.children = children;
        }
        if (step === 'error') Object.assign(container, { status: 'ERROR', errorMessage: 'UNKNOWN' });
        stand.containers.set(id, container);
        if (mediaType === 'IMAGE' && step !== 'error') fetchImage(container);
        return send(res, 200, { id });
      }

      const list = /^\/(\d+|me)\/threads$/.exec(path);
      if (list && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        const since = Number(url.searchParams.get('since') ?? 0) * 1000;
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 25), 100);
        const data = stand.posts
          .filter((p) => p.userId === token.userId && p.at >= since)
          .sort((a, b) => b.at - a.at)
          .slice(0, limit)
          // A post with no words: whether Threads lists `text` empty or leaves it out is not documented; left out here, so Builtiz reads both.
          .map((p) => ({ id: p.id, ...(p.text !== '' ? { text: p.text } : {}), permalink: p.permalink, timestamp: new Date(p.at).toISOString().replace(/\.\d{3}Z$/, '+0000'), media_type: p.mediaType }));
        return send(res, 200, { data, paging: {} });
      }

      const one = /^\/(\d+)$/.exec(path);
      if (one && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        const container = stand.containers.get(one[1]!);
        if (container && container.userId === token.userId) {
          stand.statusReads += 1;
          if (stand.statusDown) return graphError(res, 500, 2, 'Service temporarily unavailable', { is_transient: true });
          if (stand.statusLimited) return graphError(res, 400, 4, 'Application request limit reached');
          const status = statusOf(container);
          return send(res, 200, { id: container.id, status, ...(status === 'ERROR' ? { error_message: container.errorMessage ?? 'UNKNOWN' } : {}) });
        }
        const post = stand.posts.find((p) => p.id === one[1] && p.userId === token.userId);
        if (post) return send(res, 200, { id: post.id, permalink: post.permalink, text: post.text, timestamp: new Date(post.at).toISOString() });
        return graphError(res, 400, 100, "Unsupported get request. Object with ID does not exist, cannot be loaded due to missing permissions, or does not support this operation", { error_subcode: 33 });
      }

      return graphError(res, 404, 803, 'Unknown path components');
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}
