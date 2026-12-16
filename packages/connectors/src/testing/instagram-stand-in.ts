import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for Instagram through Meta's Unified Login, for tests and local demos: the sign-in page (with
 * Allow and Cancel, to press by hand, and the account to share), the code exchange, `debug_token`, `/me`,
 * `/me/assigned_instagram_accounts`, the account's profile, containers (image, carousel, Reel with its upload), their
 * status, the publish, the account's media list, in the shapes read from Meta's pages on 14 Dec 2026. It keeps a
 * ledger of every post it published, so a test counts what "Instagram" really has (`GET /ledger` from another
 * process). It is never used in production.
 */

/** What the next publish call does. */
export type InstagramPublishStep =
  | 'ok'
  /** Published, but the connection is cut before the answer. */
  | 'lost_reply'
  /** A server error, and nothing published. */
  | 'error_unsent'
  /** Code 190: the person removed Builtiz from their portfolio. */
  | 'revoked'
  /** Code 9 with subcode 2207042: the account's posts for the day are used. */
  | 'limited'
  /** Published, and still answered with a limit. Not seen from real Instagram; the engine assumes it can happen. */
  | 'stored_limited'
  /** Code 100: refused for a reason Builtiz does not name. */
  | 'refused'
  /** (#10) the account was switched to a personal one. */
  | 'personal'
  /** Code 368: Meta blocked the account from posting for a while. */
  | 'blocked';

/** What the next container create does. `error`: made, then its status turns ERROR. */
export type InstagramContainerStep = 'ok' | 'error' | 'revoked' | 'limited' | 'error_unsent' | 'aspect';

export interface InstagramAccount {
  id: string;
  username: string;
  name: string;
  /** A personal account: Meta's page does not let it be shared. */
  personal: boolean;
}

export interface InstagramContainer {
  id: string;
  userId: string;
  caption: string;
  status: 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';
  error?: string;
  readyAt: number;
  mediaType: 'IMAGE' | 'CAROUSEL' | 'REELS';
  imageUrl?: string;
  altText?: string;
  carouselItem?: boolean;
  children?: string[];
  fetching?: boolean;
  /** A Reel: how many bytes its upload brought. */
  uploaded?: number;
}

export interface InstagramPost {
  id: string;
  userId: string;
  containerId: string;
  caption: string;
  permalink: string;
  at: number;
  /** As Instagram lists it: IMAGE, CAROUSEL_ALBUM or VIDEO (a Reel). */
  mediaType: 'IMAGE' | 'CAROUSEL_ALBUM' | 'VIDEO';
  /** The description of each image, in order (empty for a Reel). */
  images: string[];
}

export interface InstagramFetch {
  url: string;
  status: number | 'failed';
  contentType: string | null;
  bytes: number;
}

export interface InstagramStandIn {
  url: string;
  appId: string;
  appSecret: string;
  configId: string;
  posts: InstagramPost[];
  containers: Map<string, InstagramContainer>;
  /** Publish calls that arrived, container creates, uploads and status reads. */
  creates: number;
  containerCreates: number;
  uploads: number;
  statusReads: number;
  /** How long a new container stays IN_PROGRESS before it is FINISHED (a Reel processing). */
  containerReadyMs: number;
  /** Every image address fetched, in order. */
  fetches: InstagramFetch[];
  /** Image containers are FINISHED without fetching their address (a test with no file host). */
  skipFetch: boolean;
  /** `debug_token` answers a server error. */
  debugTokenDown: boolean;
  /** A container's status read answers a server error. */
  statusDown: boolean;
  /** What a second publish of one container does. Not documented by Meta: Builtiz is tested against both. */
  secondPublish: 'refuse' | 'duplicate';
  /** When set, a publish takes this long: the post is made, and the answer sent, only after it, whoever still listens. */
  publishHoldMs?: number;
  /** When set, a sign-in's token ends this many seconds on (`expires_in`): a configuration whose tokens end. Unset: never, as Builtiz is set up. */
  tokenSeconds?: number;
  addAccount(id: string, username: string, name: string, options?: { personal?: boolean }): InstagramAccount;
  /** The accounts the next sign-in shares (tests). Default: the first account added. */
  share(...ids: string[]): void;
  /** Answers the sign-in page at once, as if Allow was pressed (tests); off for a person pressing it by hand. */
  autoAllow: boolean;
  /** The next sign-in grants without `instagram_content_publish`. */
  denyPublishingOnce(): void;
  next(...steps: InstagramPublishStep[]): void;
  nextContainer(...steps: InstagramContainerStep[]): void;
  /** Every token handed out stops working (the person removed Builtiz). */
  revokeAll(): void;
  postsOf(userId: string): number;
  /** A post on Instagram made outside Builtiz. */
  postedByHand(userId: string, mediaType: InstagramPost['mediaType'], images?: number, caption?: string): InstagramPost;
  /** A publish Meta answered with an error, or never answered, goes through after all: the container's post appears now. */
  publishLate(containerId: string): InstagramPost;
  close(): Promise<void>;
}

const html = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

interface Token {
  businessId: string;
  shared: string[];
  scopes: string[];
}

export async function startInstagramStandIn(options: { port?: number; appId?: string; appSecret?: string; configId?: string } = {}): Promise<InstagramStandIn> {
  const accounts = new Map<string, InstagramAccount>();
  const codes = new Map<string, { redirectUri: string; shared: string[]; scopes: string[] }>();
  const tokens = new Map<string, Token>();
  const publishScript: InstagramPublishStep[] = [];
  const containerScript: InstagramContainerStep[] = [];
  let sharing: string[] | undefined;
  let denyPublishing = false;
  let counter = 17_900_000_000_000_000n;
  const nextId = () => String((counter += 1n));

  const stand: InstagramStandIn = {
    url: '',
    appId: options.appId ?? '1680000000000001',
    appSecret: options.appSecret ?? 'stand-in-instagram-secret',
    configId: options.configId ?? '900000000000001',
    posts: [],
    containers: new Map(),
    creates: 0,
    containerCreates: 0,
    uploads: 0,
    statusReads: 0,
    containerReadyMs: 0,
    fetches: [],
    skipFetch: false,
    debugTokenDown: false,
    statusDown: false,
    secondPublish: 'refuse',
    autoAllow: true,
    addAccount(id, username, name, extra = {}) {
      const account = { id, username, name, personal: extra.personal ?? false };
      accounts.set(id, account);
      return account;
    },
    share(...ids) {
      sharing = ids;
    },
    denyPublishingOnce() {
      denyPublishing = true;
    },
    next(...steps) {
      publishScript.push(...steps);
    },
    nextContainer(...steps) {
      containerScript.push(...steps);
    },
    revokeAll() {
      tokens.clear();
    },
    postsOf(userId) {
      return stand.posts.filter((post) => post.userId === userId).length;
    },
    postedByHand(userId, mediaType, images = 1, caption = '') {
      const post: InstagramPost = { id: nextId(), userId, containerId: '', caption, permalink: `https://www.instagram.com/p/${shortcode()}/`, at: Date.now(), mediaType, images: Array.from({ length: mediaType === 'VIDEO' ? 0 : images }, () => '') };
      stand.posts.push(post);
      return post;
    },
    publishLate(containerId) {
      const container = stand.containers.get(containerId);
      if (!container) throw new Error(`no container ${containerId}`);
      // Already published, and a container is published once (`secondPublish: 'refuse'`): the late publish adds nothing.
      const published = stand.posts.find((post) => post.containerId === containerId);
      if (published && stand.secondPublish === 'refuse') return published;
      return publishContainer(container);
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };

  /** The container's post, as a publish makes it. */
  const publishContainer = (container: InstagramContainer): InstagramPost => {
    const images = container.children ? container.children.map((id) => stand.containers.get(id)!.altText ?? '') : container.mediaType === 'IMAGE' ? [container.altText ?? ''] : [];
    const mediaType = container.mediaType === 'CAROUSEL' ? 'CAROUSEL_ALBUM' : container.mediaType === 'REELS' ? 'VIDEO' : 'IMAGE';
    const post: InstagramPost = { id: nextId(), userId: container.userId, containerId: container.id, caption: container.caption, permalink: `https://www.instagram.com/${mediaType === 'VIDEO' ? 'reel' : 'p'}/${shortcode()}/`, at: Date.now(), mediaType, images };
    stand.posts.push(post);
    container.status = 'PUBLISHED';
    return post;
  };

  const shortcode = () => randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 11);
  const send = (res: ServerResponse, status: number, body: unknown) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  };
  const graphError = (res: ServerResponse, status: number, code: number, message: string, extra: Record<string, unknown> = {}) =>
    send(res, status, { error: { message, type: 'OAuthException', code, fbtrace_id: 'standin', ...extra } });
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(302, { location: to });
    res.end();
  };
  const back = (redirectUri: string, params: Record<string, string>) => {
    const url = new URL(redirectUri);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    // Meta adds `#_` to the address it sends the person back to.
    return `${url.toString()}#_`;
  };
  const grant = (redirectUri: string, shared: string[], scopes: string[]) => {
    const code = randomBytes(16).toString('hex');
    codes.set(code, { redirectUri, shared, scopes });
    return code;
  };
  const signedIn = (res: ServerResponse, value: string | null): Token | undefined => {
    const token = value ? tokens.get(value) : undefined;
    if (!token) return void graphError(res, 400, 190, 'Error validating access token: The session has been invalidated.', { error_subcode: 460 });
    return token;
  };
  const statusOf = (container: InstagramContainer): InstagramContainer['status'] => {
    if (container.children && container.status === 'IN_PROGRESS') {
      const items = container.children.map((id) => stand.containers.get(id)!);
      const states = items.map((item) => statusOf(item));
      if (states.includes('ERROR')) Object.assign(container, { status: 'ERROR', error: 'Error: 2207052' });
      else if (states.every((state) => state === 'FINISHED') && Date.now() >= container.readyAt) container.status = 'FINISHED';
      return container.status;
    }
    if (container.mediaType === 'REELS' && container.status === 'IN_PROGRESS' && !container.uploaded) return 'IN_PROGRESS';
    if (container.status === 'IN_PROGRESS' && !container.fetching && Date.now() >= container.readyAt) container.status = 'FINISHED';
    return container.status;
  };
  /** Fetches an image address as Meta's fetcher would: a JPEG within 8 MB finishes the container; anything else fails it. */
  const fetchImage = (container: InstagramContainer) => {
    if (stand.skipFetch) return;
    container.fetching = true;
    const url = container.imageUrl!;
    const fail = (code: string) => Object.assign(container, { status: 'ERROR', error: `Error: ${code}` });
    void (async () => {
      try {
        const answer = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'facebookexternalhit/1.1' } });
        const body = new Uint8Array(await answer.arrayBuffer());
        const contentType = answer.headers.get('content-type');
        stand.fetches.push({ url, status: answer.status, contentType, bytes: body.length });
        if (answer.status !== 200) fail('2207052');
        else if (contentType !== 'image/jpeg') fail('2207005');
        else if (body.length > 8 * 1024 * 1024) fail('2207004');
      } catch {
        stand.fetches.push({ url, status: 'failed', contentType: null, bytes: 0 });
        fail('2207052');
      } finally {
        container.fetching = false;
      }
    })();
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const isUpload = url.pathname.startsWith('/ig-api-upload/');
      const raw = req.method === 'POST' ? await read(req) : Buffer.alloc(0);
      const form = new URLSearchParams(isUpload ? '' : raw.toString('utf8'));
      const param = (name: string) => form.get(name) ?? url.searchParams.get(name);
      const path = url.pathname.replace(/^\/v\d+\.\d+/, '');

      if (url.pathname === '/ledger') return send(res, 200, { posts: stand.posts, creates: stand.creates });
      if (url.pathname === '/control/next' && req.method === 'POST') {
        const step = url.searchParams.get('step') as InstagramPublishStep | null;
        if (!step || !['ok', 'lost_reply', 'error_unsent', 'revoked', 'limited', 'refused', 'personal'].includes(step)) return send(res, 400, { message: 'unknown step' });
        stand.next(step);
        return send(res, 200, { next: step });
      }

      // The sign-in page (facebook.com/dialog/oauth in real life): log in, pick a portfolio, then the account to share.
      if (path === '/dialog/oauth' && req.method === 'GET') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        if (url.searchParams.get('client_id') !== stand.appId || !redirectUri) return send(res, 400, '<!doctype html><html lang="en"><title>Refused</title><p>Invalid app ID.</p></html>');
        if (url.searchParams.get('config_id') !== stand.configId) return send(res, 400, '<!doctype html><html lang="en"><title>Refused</title><p>Invalid configuration.</p></html>');
        if (stand.autoAllow) {
          const shared = (sharing ?? [accounts.keys().next().value ?? '']).filter((id) => accounts.get(id) && !accounts.get(id)!.personal);
          const scopes = denyPublishing ? ['instagram_basic'] : ['instagram_basic', 'instagram_content_publish'];
          denyPublishing = false;
          return redirect(res, back(redirectUri, { code: grant(redirectUri, shared, scopes), state }));
        }
        const choices = [...accounts.values()]
          .filter((one) => !one.personal)
          .map((one, at) => `<label><input type="radio" name="account" value="${html(one.id)}"${at === 0 ? ' checked' : ''}> @${html(one.username)}</label><br>`)
          .join('');
        return send(
          res,
          200,
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in Meta: Builtiz</title></head><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>Stand-in Meta</h1><p>Builtiz would like to access your Instagram account. Business portfolio: Stand-in.</p>
<form method="get" action="/dialog/oauth/answer">
<input type="hidden" name="redirect_uri" value="${html(redirectUri)}"><input type="hidden" name="state" value="${html(state)}">
<fieldset><legend>Instagram account to share</legend>${choices || '<p>No professional account.</p>'}</fieldset>
<button name="answer" value="allow">Allow</button> <button name="answer" value="cancel">Cancel</button>
</form></body></html>`,
        );
      }
      // A GET, as Meta's own page ends with a GET back to Builtiz, so a SameSite=Lax sign-in cookie comes along.
      if (path === '/dialog/oauth/answer' && req.method === 'GET') {
        const redirectUri = param('redirect_uri') ?? '';
        const state = param('state') ?? '';
        if (param('answer') !== 'allow') return redirect(res, back(redirectUri, { error: 'access_denied', error_reason: 'user_denied', error_description: 'Permissions error', state }));
        return redirect(res, back(redirectUri, { code: grant(redirectUri, param('account') ? [param('account')!] : [], ['instagram_basic', 'instagram_content_publish']), state }));
      }

      if (path === '/oauth/access_token' && req.method === 'GET') {
        if (param('client_id') !== stand.appId || param('client_secret') !== stand.appSecret) return graphError(res, 400, 1, 'Error validating client secret.');
        const value = param('code') ?? '';
        const code = codes.get(value);
        codes.delete(value);
        if (!code || code.redirectUri !== param('redirect_uri')) return graphError(res, 400, 100, 'This authorization code has been used.', { error_subcode: 36009 });
        const token = `EAA${randomBytes(24).toString('base64url')}`;
        tokens.set(token, { businessId: '2370000000000001', shared: code.shared, scopes: code.scopes });
        // A system user's token from a configuration that never ends: no `expires_in`, unless the test asks for one.
        return send(res, 200, { access_token: token, token_type: 'bearer', ...(stand.tokenSeconds ? { expires_in: stand.tokenSeconds } : {}) });
      }
      if (path === '/debug_token' && req.method === 'GET') {
        if (stand.debugTokenDown) return graphError(res, 500, 2, 'Service temporarily unavailable');
        if (url.searchParams.get('access_token') !== `${stand.appId}|${stand.appSecret}`) return graphError(res, 400, 190, 'Invalid OAuth access token');
        const token = tokens.get(url.searchParams.get('input_token') ?? '');
        if (!token) return send(res, 200, { data: { is_valid: false, scopes: [] } });
        return send(res, 200, { data: { type: 'SYSTEM_USER', application: 'Builtiz Posting', expires_at: 0, data_access_expires_at: 0, is_valid: true, scopes: token.scopes } });
      }
      if (path === '/me' && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        return send(res, 200, { client_business_id: token.businessId, id: '122000000000000001' });
      }
      if (path === '/me/assigned_instagram_accounts' && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        return send(res, 200, { data: token.shared.map((id) => ({ id, username: accounts.get(id)!.username })), paging: { cursors: {} } });
      }

      const publish = /^\/(\d+)\/media_publish$/.exec(path);
      if (publish && req.method === 'POST') {
        stand.creates += 1;
        const step = publishScript.shift() ?? 'ok';
        if (step === 'revoked') tokens.delete(param('access_token') ?? '');
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        if (!token.shared.includes(publish[1]!)) return graphError(res, 400, 100, 'Invalid parameter');
        if (!token.scopes.includes('instagram_content_publish')) return graphError(res, 403, 10, 'Application does not have permission for this action');
        if (step === 'personal') return graphError(res, 400, 10, '(#10) Access is denied because the instagram account type is not business or creator.');
        if (step === 'limited') return graphError(res, 400, 9, 'Application request limit reached', { error_subcode: 2207042 });
        if (step === 'blocked') return graphError(res, 400, 368, 'The action attempted has been deemed abusive or is otherwise disallowed');
        if (step === 'refused') return graphError(res, 400, 100, 'Invalid parameter');
        if (step === 'error_unsent') return graphError(res, 500, 2, 'An unexpected error has occurred. Please retry your request later.', { is_transient: true });
        const container = stand.containers.get(param('creation_id') ?? '');
        if (!container || container.userId !== publish[1]) return graphError(res, 400, 100, 'Invalid parameter', { error_subcode: 33 });
        if (container.carouselItem) return graphError(res, 400, 100, 'Invalid parameter');
        const status = statusOf(container);
        if (status === 'PUBLISHED' && stand.secondPublish === 'refuse') return graphError(res, 400, 100, 'Invalid parameter', { error_subcode: 2207008 });
        if (status === 'IN_PROGRESS') return graphError(res, 400, 9007, 'Media ID is not available', { error_subcode: 2207027 });
        if (status === 'ERROR' || status === 'EXPIRED') return graphError(res, 400, 100, 'Invalid parameter', { error_subcode: 2207020 });
        if (stand.publishHoldMs) await new Promise((resolve) => setTimeout(resolve, stand.publishHoldMs));
        const post = publishContainer(container);
        if (step === 'lost_reply') return void req.socket.destroy();
        if (step === 'stored_limited') return graphError(res, 400, 4, 'Application request limit reached');
        return send(res, 200, { id: post.id });
      }

      const create = /^\/(\d+)\/media$/.exec(path);
      if (create && req.method === 'POST') {
        stand.containerCreates += 1;
        const step = containerScript.shift() ?? 'ok';
        if (step === 'revoked') tokens.delete(param('access_token') ?? '');
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        if (step === 'limited') return graphError(res, 400, 4, 'Application request limit reached');
        if (step === 'error_unsent') return graphError(res, 500, 2, 'An unexpected error has occurred.', { is_transient: true });
        if (step === 'aspect') return graphError(res, 400, 36003, 'The aspect ratio is not supported.', { error_subcode: 2207009 });
        if (!token.shared.includes(create[1]!)) return graphError(res, 400, 100, 'Invalid parameter');
        if (!token.scopes.includes('instagram_content_publish')) return graphError(res, 403, 10, 'Application does not have permission for this action');
        const caption = param('caption') ?? '';
        if (Array.from(caption).length > 2200) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'The caption is too long.' });
        const mediaType = param('media_type') ?? 'IMAGE';
        const id = nextId();
        const container: InstagramContainer = { id, userId: create[1]!, caption, status: 'IN_PROGRESS', readyAt: Date.now() + stand.containerReadyMs, mediaType: mediaType === 'CAROUSEL' ? 'CAROUSEL' : mediaType === 'REELS' ? 'REELS' : 'IMAGE' };
        if (container.mediaType === 'IMAGE') {
          const imageUrl = param('image_url') ?? '';
          if (!/^https?:\/\//.test(imageUrl)) return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'image_url is required.' });
          const altText = param('alt_text') ?? '';
          if (Array.from(altText).length > 1000) return graphError(res, 400, 100, 'Invalid parameter');
          if (param('is_carousel_item') === 'true' && caption !== '') return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'A carousel item takes no caption.' });
          Object.assign(container, { imageUrl, altText, carouselItem: param('is_carousel_item') === 'true' });
        }
        if (container.mediaType === 'CAROUSEL') {
          const children = (param('children') ?? '').split(',').filter(Boolean);
          const items = children.map((child) => stand.containers.get(child));
          if (children.length < 2 || children.length > 10) return graphError(res, 400, 100, 'Invalid parameter', { error_subcode: 2207028 });
          if (items.some((item) => !item || !item.carouselItem || item.userId !== create[1])) return graphError(res, 400, 100, 'Invalid parameter');
          container.children = children;
        }
        if (container.mediaType === 'REELS' && param('upload_type') !== 'resumable') return graphError(res, 400, 100, 'Invalid parameter', { error_user_msg: 'This stand-in takes Reels by upload only.' });
        if (step === 'error') Object.assign(container, { status: 'ERROR', error: 'Error: 2207001' });
        stand.containers.set(id, container);
        if (container.mediaType === 'IMAGE' && step !== 'error') fetchImage(container);
        return send(res, 200, container.mediaType === 'REELS' ? { id, uri: `${stand.url}/ig-api-upload/v27.0/${id}` } : { id });
      }

      const uploadTo = /^\/ig-api-upload\/v\d+\.\d+\/(\d+)$/.exec(url.pathname);
      if (uploadTo && req.method === 'POST') {
        stand.uploads += 1;
        const auth = /^OAuth (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
        const token = signedIn(res, auth);
        if (!token) return;
        const container = stand.containers.get(uploadTo[1]!);
        if (!container || container.mediaType !== 'REELS') return send(res, 400, { debug_info: { type: 'ProcessingFailedError', message: 'Request processing failed' } });
        if (Number(req.headers.file_size) !== raw.length || req.headers.offset !== '0') return send(res, 400, { debug_info: { type: 'ProcessingFailedError', message: 'Bad size' } });
        container.uploaded = raw.length;
        container.readyAt = Date.now() + stand.containerReadyMs;
        return send(res, 200, { success: true, message: 'Upload successful' });
      }

      const list = /^\/(\d+)\/media$/.exec(path);
      if (list && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        const since = Number(url.searchParams.get('since') ?? 0) * 1000;
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 25), 100);
        const data = stand.posts
          .filter((post) => post.userId === list[1] && post.at >= since)
          .sort((a, b) => b.at - a.at)
          .slice(0, limit)
          .map((post) => ({
            id: post.id,
            ...(post.caption !== '' ? { caption: post.caption } : {}),
            media_type: post.mediaType,
            permalink: post.permalink,
            timestamp: new Date(post.at).toISOString().replace(/\.\d{3}Z$/, '+0000'),
            ...(post.mediaType === 'CAROUSEL_ALBUM' ? { children: { data: post.images.map((_, at) => ({ id: `${post.id}${at}` })) } } : {}),
          }));
        return send(res, 200, { data, paging: {} });
      }

      const one = /^\/(\d+)$/.exec(path);
      if (one && req.method === 'GET') {
        const token = signedIn(res, param('access_token'));
        if (!token) return;
        const container = stand.containers.get(one[1]!);
        if (container && token.shared.includes(container.userId)) {
          stand.statusReads += 1;
          if (stand.statusDown) return graphError(res, 500, 2, 'Service temporarily unavailable', { is_transient: true });
          const status = statusOf(container);
          return send(res, 200, { id: container.id, status_code: status, ...(status === 'ERROR' ? { status: container.error ?? 'Error' } : {}) });
        }
        const post = stand.posts.find((p) => p.id === one[1] && token.shared.includes(p.userId));
        if (post) return send(res, 200, { id: post.id, permalink: post.permalink });
        const account = accounts.get(one[1]!);
        if (account && token.shared.includes(account.id)) {
          if (account.personal) return graphError(res, 400, 10, '(#10) Access is denied because the instagram account type is not business or creator.');
          return send(res, 200, { id: account.id, username: account.username, name: account.name, profile_picture_url: `https://scontent.cdninstagram.example/${account.id}.jpg` });
        }
        return graphError(res, 400, 100, 'Unsupported get request. Object with ID does not exist.', { error_subcode: 33 });
      }

      return graphError(res, 404, 803, 'Unknown path components');
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}

function read(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
