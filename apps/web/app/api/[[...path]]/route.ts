import type { NextRequest } from 'next/server';
import { CLIENT_HEADER, clientAddress, planCall } from '../../../lib/proxy-rules';

/**
 * The web app's proxy to the API. Browsers call the web app's own address, so
 * the cookie belongs to one site; this handler passes on the calls that
 * `lib/proxy-rules.ts` allows, with the cookie, and adds the proxy's secret
 * header, which the hosted API asks for (PROXY_SECRETS on the API host).
 *
 * API_URL is where the API answers. In development it defaults to the local
 * API. Anywhere else it must be set.
 */
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 15_000;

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
  const address = clientAddress(request.headers.get('x-real-ip'), request.headers.get('x-forwarded-for'));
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

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(plan.hasBody ? { body: await request.text() } : {}),
      cache: 'no-store',
      // A sign-in at a network ends in a redirect; the browser follows it, not this proxy.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const passed = new Headers({ 'cache-control': 'no-store' });
    const type = upstream.headers.get('content-type');
    if (type) passed.set('content-type', type);
    const location = upstream.headers.get('location');
    if (location) passed.set('location', location);
    for (const cookie of upstream.headers.getSetCookie()) passed.append('set-cookie', cookie);
    const empty = upstream.status === 204 || upstream.status === 304 || (upstream.status >= 300 && upstream.status < 400);
    return new Response(empty ? null : await upstream.text(), { status: upstream.status, headers: passed });
  } catch {
    return answer(502, 'Builtiz did not answer in time. Try again in 1 minute.');
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };
