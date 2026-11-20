import type { NextRequest } from 'next/server';
import { CLIENT_HEADER, clientAddress, isJson, planCall } from '../../../lib/proxy-rules';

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
 * the caller's address to `x-forwarded-for`. The default is 1 (a host such as
 * Vercel, or one reverse proxy). Set 0 when the web app is reached directly.
 */
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 15_000;
/** The largest body passed on: the API reads no more than this. */
const BODY_MAX_BYTES = 100_000;

const TOO_LARGE = 'The request is too large, so nothing was changed. Send less than 100 KB.';

function apiUrl(): string | undefined {
  return process.env.API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
}

function answer(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'cache-control': 'no-store' } });
}

async function forward(request: NextRequest, context: { params: Promise<{ path?: string[] }> }): Promise<Response> {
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
  if (plan.hasBody) headers.set('content-type', 'application/json');
  // The signed-in person's cookie, and where the call came from, so the API can check both itself.
  for (const name of ['cookie', 'origin', 'user-agent']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // The caller's address, for the API's limits on guessing. Only this proxy can set it: the API takes it only with the secret.
  const address = clientAddress(request.headers.get('x-forwarded-for'), Number(process.env.TRUSTED_PROXY_HOPS ?? 1));
  if (address) headers.set('x-builtiz-client-ip', address);

  const target = new URL(plan.path, base);
  if (plan.search === 'all') target.search = request.nextUrl.search;
  if (plan.search === 'drafts-list') {
    // The list takes search words and a page mark. No other part of the address is passed on.
    for (const name of ['q', 'after']) {
      const value = request.nextUrl.searchParams.get(name);
      if (value) target.searchParams.set(name, value);
    }
  }

  let body: string | undefined;
  if (plan.hasBody) {
    // A body far over the limit is refused by its stated size, before any of it is read.
    if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX_BYTES) return answer(413, TOO_LARGE);
    body = await request.text();
    if (new TextEncoder().encode(body).length > BODY_MAX_BYTES) return answer(413, TOO_LARGE);
  }

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: 'no-store',
      // A sign-in at a network ends in a redirect; the browser follows it, not this proxy.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The browser is told never to guess a type, and only JSON is passed back: nothing answered here can run as a page.
    const passed = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    const location = upstream.headers.get('location');
    if (location) passed.set('location', location);
    for (const cookie of upstream.headers.getSetCookie()) passed.append('set-cookie', cookie);
    const empty = upstream.status === 204 || upstream.status === 304 || (upstream.status >= 300 && upstream.status < 400);
    if (empty) return new Response(null, { status: upstream.status, headers: passed });
    if (!isJson(upstream.headers.get('content-type'))) return answer(502, 'Builtiz gave an answer this app cannot read. Try again in 1 minute.');
    passed.set('content-type', 'application/json');
    return new Response(await upstream.text(), { status: upstream.status, headers: passed });
  } catch {
    return answer(502, 'Builtiz did not answer in time. Try again in 1 minute.');
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };
