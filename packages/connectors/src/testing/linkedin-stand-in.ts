import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for LinkedIn, for tests and local demos: its sign-in page
 * (with Allow and Cancel, to press by hand), the token exchange, the person's
 * id and name, the Posts API and image uploads (initializeUpload, the PUT with the token, an image's status while
 * it processes, one image or 2 to 20 on a post), in the shapes read from
 * LinkedIn's documentation on 23 Nov 2026. It keeps a ledger of every post it
 * stored, so a test counts what "LinkedIn" really has; `GET /ledger` answers
 * the same ledger to a test in another process. It is never used in production.
 */

/** What the next create call does. */
export type LinkedInCreateStep =
  | 'ok'
  /** Stored, but the connection is cut before the reply. */
  | 'lost_reply'
  /** A server error, and nothing stored. */
  | 'error_unsent'
  /** 401: the person removed Builtiz on LinkedIn, or the sign-in ran out. */
  | 'revoked'
  | 'limited'
  | 'refused'
  | 'forbidden'
  /** Every image no post uses is gone before the create checks the post's images (400 `INVALID_URN_ID`). */
  | 'image_gone';

/** One uploaded image, as `GET /rest/images/{urn}` answers it. */
export interface LinkedInStandInImage {
  urn: string;
  owner: string;
  status: 'WAITING_UPLOAD' | 'PROCESSING' | 'AVAILABLE' | 'PROCESSING_FAILED';
  bytes: number;
  /** When processing ends (ms since the epoch); PROCESSING until then. */
  readyAt: number;
  /** The post that holds it, once one does. */
  postId: string | null;
}

export interface LinkedInPerson {
  sub: string;
  name: string;
}

export interface LinkedInStandIn {
  url: string;
  clientId: string;
  clientSecret: string;
  /** Every post stored, in order. */
  posts: Array<{ id: string; author: string; commentary: string; article?: Record<string, unknown>; images?: Array<{ id: string; altText?: string }> }>;
  /** How many create calls arrived, and image uploads. */
  creates: number;
  uploads: number;
  addPerson(sub: string, name: string): LinkedInPerson;
  /** Who is signed in to "LinkedIn" in the browser: the sign-in page answers for them. */
  signInAs(sub: string): void;
  /** Scripts the next create calls; any call past the script succeeds. */
  next(...steps: LinkedInCreateStep[]): void;
  /** Every sign-in handed out stops working, as when the person removes Builtiz on LinkedIn. */
  revokeAll(): void;
  /** Answers the sign-in page at once, as if Allow was pressed (tests); off for a person pressing it by hand. */
  autoAllow: boolean;
  /** Ask the next sign-in to leave posting unticked. */
  denyPostingOnce(): void;
  postsOf(author: string, text?: string): number;
  /** Every image upload started, by URN. */
  images: Map<string, LinkedInStandInImage>;
  /** How long an image stays PROCESSING after its bytes arrive, in ms (default 300). */
  processingMs: number;
  /** The next this many uploads fail in processing (PROCESSING_FAILED), as a file LinkedIn cannot read does. */
  failProcessing: number;
  /** `GET /rest/images` refuses a sign-in with only `w_member_social` (403), as LinkedIn's page says it may. */
  imageReadsRefused: boolean;
  /** The next `count` image PUTs answer this status and keep nothing. */
  failUploads(count: number, status: number): void;
  /** The image PUTs that arrived with the bearer token, and without it. */
  uploadTokens: { with: number; without: number };
  /** A page to link to, with a title, a description and an image. */
  pageUrl: string;
  close(): Promise<void>;
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ALL_SCOPES = 'openid,profile,w_member_social';

const html = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export async function startLinkedInStandIn(options: { port?: number; clientId?: string; clientSecret?: string } = {}): Promise<LinkedInStandIn> {
  const people = new Map<string, LinkedInPerson>();
  const codes = new Map<string, { sub: string; redirectUri: string; scope: string; at: number }>();
  const tokens = new Map<string, { sub: string; scope: string }>();
  const uploads = new Map<string, string>();
  const uploadFaults: number[] = [];
  const script: LinkedInCreateStep[] = [];
  let current: string | undefined;
  let denyPosting = false;
  let postCounter = 7_300_000_000_000_000_000n;

  const stand: LinkedInStandIn = {
    url: '',
    pageUrl: '',
    clientId: options.clientId ?? 'stand-in-client',
    clientSecret: options.clientSecret ?? 'stand-in-secret',
    posts: [],
    creates: 0,
    uploads: 0,
    autoAllow: true,
    addPerson(sub, name) {
      const person = { sub, name };
      people.set(sub, person);
      current ??= sub;
      return person;
    },
    signInAs: (sub) => void (current = sub),
    next: (...steps) => void script.push(...steps),
    revokeAll: () => tokens.clear(),
    denyPostingOnce: () => void (denyPosting = true),
    images: new Map(),
    processingMs: 300,
    imageReadsRefused: false,
    failProcessing: 0,
    failUploads: (count, status) => void uploadFaults.push(...Array.from({ length: count }, () => status)),
    uploadTokens: { with: 0, without: 0 },
    postsOf: (author, text) => stand.posts.filter((p) => p.author === author && (text === undefined || p.commentary === text)).length,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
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
  const bearer = (req: IncomingMessage) => tokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const error = (res: ServerResponse, status: number, code: string, message: string, serviceErrorCode?: number) =>
    send(res, status, { status, code, message, ...(serviceErrorCode ? { serviceErrorCode } : {}) });
  const back = (redirectUri: string, params: Record<string, string>) => {
    const to = new URL(redirectUri);
    for (const [name, value] of Object.entries(params)) to.searchParams.set(name, value);
    return to.toString();
  };
  const grant = (sub: string, redirectUri: string, scope: string) => {
    const code = randomBytes(16).toString('hex');
    codes.set(code, { sub, redirectUri, scope, at: Date.now() });
    return code;
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const raw = req.method === 'POST' || req.method === 'PUT' ? await read(req) : Buffer.alloc(0);

      if (url.pathname === '/page') {
        return send(res, 200, `<html><head><title>Plain title</title><meta property="og:title" content="A page about Builtiz"><meta property="og:description" content="What the page says."><meta property="og:image" content="/image.png"></head><body></body></html>`);
      }
      if (url.pathname === '/image.png') return send(res, 200, PNG, { 'content-type': 'image/png' });
      if (url.pathname === '/ledger') return send(res, 200, { posts: stand.posts, creates: stand.creates });
      // Controls, for a test or a person trying the demo from another process: what the next create does, or
      // that every sign-in stops working.
      if (url.pathname === '/control/next' && req.method === 'POST') {
        const step = url.searchParams.get('step') as LinkedInCreateStep | null;
        if (!step || !['ok', 'lost_reply', 'error_unsent', 'revoked', 'limited', 'refused', 'forbidden', 'image_gone'].includes(step)) return send(res, 400, { message: 'unknown step' });
        stand.next(step);
        return send(res, 200, { next: step });
      }
      if (url.pathname === '/control/revoke' && req.method === 'POST') {
        stand.revokeAll();
        return send(res, 200, { revoked: true });
      }

      if (url.pathname === '/oauth/v2/authorization' && req.method === 'GET') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        if (url.searchParams.get('client_id') !== stand.clientId || !redirectUri) return send(res, 400, '<p>The app is not known.</p>');
        const scope = (url.searchParams.get('scope') ?? '').split(' ').join(',');
        if (stand.autoAllow && current) {
          const allowed = denyPosting ? scope.replace(',w_member_social', '') : scope;
          denyPosting = false;
          return redirect(res, back(redirectUri, { code: grant(current, redirectUri, allowed), state }));
        }
        const options = [...people.values()].map((p) => `<label><input type="radio" name="sub" value="${html(p.sub)}"${p.sub === current ? ' checked' : ''}> ${html(p.name)}</label><br>`).join('');
        return send(
          res,
          200,
          `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in LinkedIn: sign in</title></head><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>Stand-in LinkedIn</h1><p>Builtiz would like to use your LinkedIn account.</p>
<form method="post" action="/oauth/v2/authorization/answer">
<input type="hidden" name="redirect_uri" value="${html(redirectUri)}"><input type="hidden" name="state" value="${html(state)}"><input type="hidden" name="scope" value="${html(scope)}">
<fieldset><legend>Signed in as</legend>${options}</fieldset>
<p><label><input type="checkbox" name="post" value="yes" checked> Create, modify, and delete posts on your behalf</label></p>
<button name="answer" value="allow">Allow</button> <button name="answer" value="cancel">Cancel</button>
</form></body></html>`,
        );
      }
      if (url.pathname === '/oauth/v2/authorization/answer' && req.method === 'POST') {
        const form = new URLSearchParams(raw.toString('utf8'));
        const redirectUri = form.get('redirect_uri') ?? '';
        const state = form.get('state') ?? '';
        if (form.get('answer') !== 'allow') return redirect(res, back(redirectUri, { error: 'user_cancelled_authorize', error_description: 'The user cancelled the authorization', state }));
        const sub = form.get('sub') ?? current ?? '';
        const scope = form.get('post') === 'yes' ? (form.get('scope') ?? '') : (form.get('scope') ?? '').replace(',w_member_social', '');
        return redirect(res, back(redirectUri, { code: grant(sub, redirectUri, scope), state }));
      }
      if (url.pathname === '/oauth/v2/accessToken' && req.method === 'POST') {
        const form = new URLSearchParams(raw.toString('utf8'));
        if (form.get('client_id') !== stand.clientId || form.get('client_secret') !== stand.clientSecret) {
          return send(res, 401, { error: 'invalid_client', error_description: 'Client authentication failed' });
        }
        const code = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        if (!code || code.redirectUri !== form.get('redirect_uri') || Date.now() - code.at > 30 * 60_000) {
          return send(res, 400, { error: 'invalid_request', error_description: 'Unable to retrieve access token: authorization code not found' });
        }
        const token = `AQ${randomBytes(24).toString('base64url')}`;
        tokens.set(token, { sub: code.sub, scope: code.scope || ALL_SCOPES });
        return send(res, 200, { access_token: token, expires_in: 5_184_000, scope: code.scope || ALL_SCOPES, token_type: 'Bearer', id_token: 'unused' });
      }
      if (url.pathname === '/v2/userinfo') {
        const token = bearer(req);
        if (!token) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        const person = people.get(token.sub)!;
        return send(res, 200, { sub: person.sub, name: person.name, given_name: person.name.split(' ')[0], locale: { country: 'US', language: 'en' }, picture: `https://media.licdn.example/${person.sub}.png` });
      }
      if (url.pathname === '/rest/images' && url.searchParams.get('action') === 'initializeUpload') {
        const who = bearer(req);
        if (!who) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        let asked: Record<string, unknown> = {};
        try {
          asked = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        } catch {
          return error(res, 400, 'BAD_REQUEST', 'Malformed JSON');
        }
        const owner = (asked.initializeUploadRequest as { owner?: unknown } | undefined)?.owner;
        // "For images with member URN owners, the caller must match the image owner."
        if (owner !== `urn:li:person:${who.sub}`) return error(res, 403, 'ACCESS_DENIED', 'Caller is not the owner of the image');
        stand.uploads += 1;
        const id = `urn:li:image:D4E${stand.uploads}`;
        uploads.set(String(stand.uploads), id);
        stand.images.set(id, { urn: id, owner: String(owner), status: 'WAITING_UPLOAD', bytes: 0, readyAt: 0, postId: null });
        return send(res, 200, { value: { uploadUrlExpiresAt: Date.now() + 86_400_000, uploadUrl: `${stand.url}/upload/${stand.uploads}`, image: id } });
      }
      if (url.pathname.startsWith('/upload/') && req.method === 'PUT') {
        // "The upload call requires a valid OAuth token in the 'Authorization' header."
        if (req.headers.authorization) stand.uploadTokens.with += 1;
        else stand.uploadTokens.without += 1;
        if (!bearer(req)) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        const fault = uploadFaults.shift();
        if (fault !== undefined) return error(res, fault, 'UPLOAD_FAILED', 'The upload failed');
        const image = stand.images.get(uploads.get(url.pathname.slice('/upload/'.length)) ?? '');
        if (!image) return error(res, 404, 'NOT_FOUND', 'no such upload');
        image.bytes = raw.length;
        // JPEG, PNG and GIF only; anything else fails in processing, as LinkedIn says ("unsupported file format").
        const known = raw.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) || raw.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) || raw.subarray(0, 3).toString('latin1') === 'GIF';
        const fails = stand.failProcessing > 0;
        if (fails) stand.failProcessing -= 1;
        image.status = known && !fails ? 'PROCESSING' : 'PROCESSING_FAILED';
        image.readyAt = Date.now() + stand.processingMs;
        return send(res, 201, '');
      }
      if (url.pathname.startsWith('/rest/images/') && req.method === 'GET') {
        const who = bearer(req);
        if (!who) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        if (!req.headers['linkedin-version']) return error(res, 400, 'VERSION_MISSING', 'A version must be present.');
        // "tokens with only w_member_social permissions would be unable to perform a GET call for rest/images"
        if (stand.imageReadsRefused) return error(res, 403, 'ACCESS_DENIED', 'Accessing this image resource is forbidden. Please check your permissions for this resource');
        const image = stand.images.get(decodeURIComponent(url.pathname.slice('/rest/images/'.length)));
        if (!image) return error(res, 404, 'NOT_FOUND', 'Could not find entity');
        if (image.status === 'PROCESSING' && Date.now() >= image.readyAt) image.status = 'AVAILABLE';
        return send(res, 200, { id: image.urn, owner: image.owner, status: image.status });
      }
      if (url.pathname === '/rest/posts' && req.method === 'POST') {
        stand.creates += 1;
        const step = script.shift() ?? 'ok';
        const token = bearer(req);
        if (!req.headers['linkedin-version']) return error(res, 400, 'VERSION_MISSING', 'A version must be present.');
        if (step === 'revoked' || !token) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        if (step === 'forbidden' || !token.scope.includes('w_member_social')) return error(res, 403, 'ACCESS_DENIED', 'Not enough permissions to access: partnerApiPostsExternal.CREATE.20261101', 100);
        if (step === 'limited') return error(res, 429, 'TOO_MANY_REQUESTS', 'Resource level throttle limit for calls to this resource is reached.');
        if (step === 'refused') return error(res, 422, 'UNPROCESSABLE_ENTITY', 'ERROR :: /commentary :: is too long');
        if (step === 'error_unsent') return error(res, 503, 'SERVICE_UNAVAILABLE', 'Service unavailable');
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        } catch {
          return error(res, 400, 'BAD_REQUEST', 'Malformed JSON');
        }
        if (body.author !== `urn:li:person:${token.sub}`) return error(res, 403, 'ACCESS_DENIED', 'Member does not match the author');
        const content = (body.content ?? {}) as { article?: Record<string, unknown>; media?: { id?: unknown; altText?: unknown }; multiImage?: { images?: unknown } };
        const named: Array<{ id: string; altText?: string }> = [];
        if (content.media) named.push({ id: String(content.media.id), ...(typeof content.media.altText === 'string' ? { altText: content.media.altText } : {}) });
        if (content.multiImage) {
          const list = Array.isArray(content.multiImage.images) ? (content.multiImage.images as Array<{ id?: unknown; altText?: unknown }>) : [];
          // "Minimum of 2 images and maximum of 20 images."
          if (list.length < 2 || list.length > 20) return error(res, 422, 'UNPROCESSABLE_ENTITY', 'ERROR :: /content/multiImage/images :: must hold 2 to 20 images');
          for (const one of list) named.push({ id: String(one.id), ...(typeof one.altText === 'string' ? { altText: one.altText } : {}) });
        }
        const thumbnail = typeof content.article?.thumbnail === 'string' ? content.article.thumbnail : undefined;
        if (step === 'image_gone') for (const [urn, one] of stand.images) if (!one.postId) stand.images.delete(urn);
        for (const one of named) {
          const image = stand.images.get(one.id);
          if (!image || image.owner !== body.author) return error(res, 400, 'INVALID_URN_ID', `The URN ID provided is invalid: ${one.id}`);
          if ((one.altText ?? '').length > 4086) return error(res, 422, 'UNPROCESSABLE_ENTITY', 'ERROR :: altText :: is too long');
          if (image.status === 'PROCESSING' && Date.now() >= image.readyAt) image.status = 'AVAILABLE';
          // What LinkedIn does with a post whose image is not ready is not documented: the stand-in refuses it.
          if (image.status !== 'AVAILABLE') return error(res, 422, 'UNPROCESSABLE_ENTITY', `ERROR :: ${one.id} :: is not available`);
        }
        if (thumbnail) {
          const image = stand.images.get(thumbnail);
          if (!image || image.owner !== body.author) return error(res, 400, 'INVALID_URN_ID', `The URN ID provided is invalid: ${thumbnail}`);
          if (image.status === 'PROCESSING' && Date.now() >= image.readyAt) image.status = 'AVAILABLE';
          if (image.status !== 'AVAILABLE') return error(res, 422, 'UNPROCESSABLE_ENTITY', `ERROR :: ${thumbnail} :: is not available`);
        }
        postCounter += 1n;
        const id = `urn:li:share:${postCounter}`;
        const article = content.article;
        for (const one of named) {
          const image = stand.images.get(one.id)!;
          image.status = 'AVAILABLE';
          image.postId = id;
        }
        if (thumbnail) {
          const image = stand.images.get(thumbnail)!;
          image.status = 'AVAILABLE';
          image.postId = id;
        }
        stand.posts.push({ id, author: String(body.author), commentary: String(body.commentary), ...(article ? { article } : {}), ...(named.length > 0 ? { images: named } : {}) });
        if (step === 'lost_reply') return void req.socket.destroy();
        return send(res, 201, '', { 'x-restli-id': id, 'content-type': 'application/json' });
      }
      if (url.pathname.startsWith('/rest/posts/') && req.method === 'DELETE') {
        if (!bearer(req)) return error(res, 401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user', 65601);
        const id = decodeURIComponent(url.pathname.slice('/rest/posts/'.length));
        const at = stand.posts.findIndex((p) => p.id === id);
        if (at >= 0) stand.posts.splice(at, 1);
        return send(res, 204, '');
      }
      return error(res, 404, 'NOT_FOUND', 'no such resource');
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stand.pageUrl = `${stand.url}/page`;
  return stand;
}
