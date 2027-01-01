import { commitOf } from '@builtiz/contracts';
import type { NextRequest } from 'next/server';
import { authorizeFallback, cappedRange, keptFor, plainMark, CLIENT_HEADER, clientAddress, FETCH_MODE_HEADER, isJson, isStoredImage, notReachedLine, originPassedOn, PASSED_ON, planCall, SEARCH_NAMES } from '../../../lib/proxy-rules';
import { isPageLoad } from '../../../lib/signed-out';
import { forwardAssistantCall } from '../../../lib/assistant-forward';
import { readSiteSettings } from '../../../lib/site-host';
import { checkoutForPurchase, readWebBilling } from '../../../lib/billing-config';

/**
 * The web app's proxy to the API. Browsers call the web app's own address, so
 * the cookie belongs to one site; this handler passes on the calls that
 * `lib/proxy-rules.ts` allows, with the cookie, and adds the proxy's secret
 * header, which the hosted API asks for (PROXY_SECRETS on the API host).
 *
 * API_URL is where the API answers. In development it defaults to the local
 * API. Anywhere else it must be set.
 *
 * TRUSTED_PROXY_HOPS is how many proxies stand in front of this web app and add
 * the caller's address to `x-forwarded-for`. The default is 0: with nothing said,
 * no address a request carries is believed, because a caller could have written
 * it. Set 1 on a host such as Vercel, or behind one reverse proxy.
 */
export const dynamic = 'force-dynamic';
/**
 * Seconds the host lets one call run. An assistant's token call waits for the API up to `SIGN_IN_WAIT_MS` (55 s,
 * `lib/proxy-rules.ts`); every other call still gives up after 15.
 */
export const maxDuration = 60;

const TIMEOUT_MS = 15_000;

/** The site host and the app's address, when this copy has public pages. */
const site = readSiteSettings(process.env);
/** The largest body passed on: the API reads no more than this. */
const BODY_MAX_BYTES = 100_000;

const TOO_LARGE = 'The request is too large, so nothing was changed. Send less than 100 KB.';

/**
 * Reads a body, and stops the moment it passes the limit. The size a caller states is not believed, and a body
 * larger than the limit is never held in memory whole. Answers nothing when the body is too large.
 */
async function readUpTo(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<string | undefined> {
  if (!stream) return '';
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

function apiUrl(): string | undefined {
  return process.env.API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
}

function answer(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'cache-control': 'no-store' } });
}

async function forward(request: NextRequest, context: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  // An AI assistant's own server: the sign-in's token, registration and hand-back, with no browser and no cookie.
  const assistantAnswer = await forwardAssistantCall(request);
  if (assistantAnswer) return assistantAnswer;
  const { path = [] } = await context.params;
  const plan = planCall({
    method: request.method,
    path,
    origin: request.headers.get('origin'),
    ownOrigin: request.nextUrl.origin,
    host: request.headers.get('host'),
    contentType: request.headers.get('content-type'),
    clientHeader: request.headers.get(CLIENT_HEADER),
    fetchSite: request.headers.get('sec-fetch-site'),
  });
  if (plan.kind === 'refuse') return answer(plan.status, plan.message);
  const base = apiUrl();
  if (!base) return answer(503, 'This copy of Builtiz is not turned on yet. Nothing was changed.');

  const headers = new Headers({ accept: request.headers.get('accept') ?? 'application/json' });
  const secret = process.env.PROXY_SECRET;
  if (secret) headers.set('x-builtiz-proxy-secret', secret);
  // Keep the web app's Paddle environment aligned with the authenticated API's billing environment.
  if ((request.method === 'GET' && (plan.path === '/api/plan' || plan.path === '/api/plan/usage')) ||
      (request.method === 'POST' && plan.path === '/api/plan/checkout')) {
    const billing = readWebBilling(process.env);
    if (request.method === 'POST' && !checkoutForPurchase(billing)) {
      return Response.json(
        { code: 'checkout_not_opened', message: 'No checkout was opened. Try again later or contact support.' },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      );
    }
    headers.set('x-builtiz-billing-mode', billing?.mode ?? 'off');
  }
  if (plan.hasBody) headers.set('content-type', 'application/json');
  for (const name of PASSED_ON) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // A video plays in pieces: the browser asks for a range of the file, and gets that part back (206).
  const range = plan.answers === 'image' ? cappedRange(request.headers.get('range')) : null;
  if (range) headers.set('range', range);
  // A browser that holds a file says which (its mark): the API answers "not changed" and no bytes are sent again.
  const held = plan.answers === 'image' && !range ? plainMark(request.headers.get('if-none-match')) : null;
  if (held) headers.set('if-none-match', held);
  // How the browser made the call, in a header of our own: Node's fetch always sends `sec-fetch-mode: cors`, and the
  // sign-in library answers a `cors` call to an assistant's sign-in link with JSON instead of sending the browser on.
  // The API puts the browser's word back (app.module.ts). A browser that says nothing (an older Safari) opens a page.
  headers.set(FETCH_MODE_HEADER, request.headers.get('sec-fetch-mode') ?? 'navigate');
  // The site's own calls come from the site host; planCall has checked that page is this app's own.
  const origin = originPassedOn({ path: plan.path, origin: request.headers.get('origin'), ...site });
  if (origin) headers.set('origin', origin);
  // The caller's address, for the API's limits on guessing. Only this proxy can set it: the API takes it only with the secret.
  const address = clientAddress(request.headers.get('x-forwarded-for'), Number(process.env.TRUSTED_PROXY_HOPS ?? 0));
  if (address) headers.set('x-builtiz-client-ip', address);

  const target = new URL(plan.path, base);
  if (plan.search === 'all') target.search = request.nextUrl.search;
  if (plan.search === 'approvals-list' || plan.search === 'drafts-list' || plan.search === 'posts-list' || plan.search === 'deliveries' || plan.search === 'connect-return' || plan.search === 'link-preview' || plan.search === 'assistant-request' || plan.search === 'assistant-code') {
    // A list takes only the named parts of the address (lib/proxy-rules.ts, `SEARCH_NAMES`). Nothing else is passed on.
    for (const name of SEARCH_NAMES[plan.search]) {
      const value = request.nextUrl.searchParams.get(name);
      if (value) target.searchParams.set(name, value);
    }
  }

  let body: string | undefined;
  if (plan.hasBody) {
    body = await readUpTo(request.body, BODY_MAX_BYTES);
    if (body === undefined) return answer(413, TOO_LARGE);
  }

  // A browser that opened an assistant's sign-in link gets a page when the API did not answer it, never JSON.
  const toPage = (status: number | null): Response | null => {
    const location = authorizeFallback({ path: plan.path, pageLoad: isPageLoad(request.method, request.headers), status, search: request.nextUrl.search });
    return location ? new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } }) : null;
  };

  // The health check also says which commit this web app runs, beside the API's in the answer, and also when the API
  // did not answer: just after a merge is when someone looks (9 Dec; code review).
  const webCommit = plan.path === '/api/healthz' ? commitOf(process.env.VERCEL_GIT_COMMIT_SHA) : null;
  const stamped = (response: Response): Response => {
    if (webCommit) response.headers.set('x-builtiz-web-commit', webCommit);
    return response;
  };

  // The wait covers the answer whole, except a stored file's body: a video may take longer than that to play through.
  const waited = new AbortController();
  const timer = setTimeout(() => waited.abort(new DOMException('The operation timed out.', 'TimeoutError')), TIMEOUT_MS);
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: 'no-store',
      // A sign-in at a network ends in a redirect; the browser follows it, not this proxy.
      redirect: 'manual',
      signal: waited.signal,
    });
    // The browser is told never to guess a type, and only JSON is passed back: nothing answered here can run as a page.
    const passed = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    const reference = upstream.headers.get('x-builtiz-reference');
    if (upstream.status >= 500 && reference && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(reference)) passed.set('x-builtiz-reference', reference);
    if (plan.path === '/api/support' && upstream.status === 202 && reference && /^sup_[0-9a-f]{32}$/.test(reference)) {
      passed.set('x-builtiz-reference', reference);
    }
    const location = upstream.headers.get('location');
    if (location) passed.set('location', location);
    for (const cookie of upstream.headers.getSetCookie()) passed.append('set-cookie', cookie);
    // How long to wait after too many tries, so a screen can say it.
    const wait = upstream.headers.get('x-retry-after') ?? upstream.headers.get('retry-after');
    if (wait && /^\d{1,6}$/.test(wait)) passed.set('retry-after', wait);
    if (webCommit) passed.set('x-builtiz-web-commit', webCommit);
    const empty = upstream.status === 204 || upstream.status === 304 || (upstream.status >= 300 && upstream.status < 400);
    if (plan.answers === 'image' && upstream.status === 304) {
      // "Not changed": the browser keeps its copy, under the same mark and for as long as the API said.
      const mark = plainMark(upstream.headers.get('etag'));
      if (mark) passed.set('etag', mark);
      passed.set('cache-control', keptFor(upstream.headers.get('cache-control')));
      return new Response(null, { status: 304, headers: passed });
    }
    if (empty) return new Response(null, { status: upstream.status, headers: passed });
    // A stored image, for its owner's screen: passed back as that image and nothing else, kept by this browser only.
    // A post's image for the network fetching it: the same, and kept by nobody, so its address ends with the send.
    const ownScreen = plan.answers === 'image' && (upstream.status === 200 || upstream.status === 206);
    const forNetwork = plan.answers === 'post-image' && upstream.status === 200;
    if ((ownScreen || forNetwork) && isStoredImage(upstream.headers.get('content-type'))) {
      if (ownScreen) clearTimeout(timer);
      passed.set('content-type', upstream.headers.get('content-type')!.trim().toLowerCase());
      passed.set('cache-control', plan.answers === 'post-image' ? 'no-store' : keptFor(upstream.headers.get('cache-control')));
      const mark = ownScreen && upstream.status === 200 ? plainMark(upstream.headers.get('etag')) : null;
      if (mark) passed.set('etag', mark);
      const length = upstream.headers.get('content-length');
      if (plan.answers === 'post-image' && length && /^\d{1,10}$/.test(length)) passed.set('content-length', length);
      passed.set('content-disposition', 'inline');
      if (ownScreen) for (const name of ['accept-ranges', 'content-range', 'content-length']) {
        const value = upstream.headers.get(name);
        if (value) passed.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers: passed });
    }
    if (plan.answers === 'image' && upstream.status === 416) return new Response(null, { status: 416, headers: passed });
    if (!isJson(upstream.headers.get('content-type'))) return toPage(null) ?? stamped(answer(502, 'Builtiz gave an answer this app cannot read. Try again in 1 minute.'));
    const page = toPage(upstream.status);
    if (page) return page;
    passed.set('content-type', 'application/json');
    return new Response(await upstream.text(), { status: upstream.status, headers: passed });
  } catch (error) {
    return toPage(null) ?? stamped(answer(502, notReachedLine(error)));
  } finally {
    // A stored file's body streams on with no wait; every other answer is read whole by now.
    clearTimeout(timer);
  }
}

export { forward as GET, forward as HEAD, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
