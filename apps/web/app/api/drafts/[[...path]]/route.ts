import type { NextRequest } from 'next/server';

/**
 * The web app's proxy to the API, for drafts only. Browsers call the web app's
 * own address; this handler passes the call on and adds the proxy's secret
 * header, which the hosted API asks for (PROXY_SECRETS on the API host).
 *
 * API_URL is where the API answers. In development it defaults to the local
 * API. Anywhere else it must be set: with no sign-in yet, pointing a public web
 * app at the API opens the drafts to everyone who has the web app's address.
 */
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 15_000;

function apiUrl(): string | undefined {
  return process.env.API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
}

function answer(status: number, message: string): Response {
  return Response.json({ message }, { status });
}

async function forward(request: NextRequest, context: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  const { path = [] } = await context.params;
  // Only the list, one draft by its id, and "restore" for one draft exist. Nothing else is passed on.
  const [id, action, ...rest] = path;
  const restoring = action === 'restore' && request.method === 'POST';
  if (rest.length > 0 || (action !== undefined && !restoring) || (id !== undefined && !UUID.test(id))) {
    return answer(404, "Builtiz couldn't find this draft. It may have been deleted.");
  }
  // A page on another site may not use this proxy: a browser names the calling site in `origin`.
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin && origin.replace(/^https?:\/\//, '') !== request.headers.get('host')) {
    return answer(403, 'Builtiz answers this address only through its own app, so nothing was changed.');
  }
  const hasBody = request.method !== 'GET' && request.method !== 'DELETE';
  // Only JSON is passed on. A form sent from another page never reaches the API as a draft.
  if (hasBody && !/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return answer(415, 'The request had no draft in it, so nothing was saved. Send the draft as a JSON object.');
  }
  const base = apiUrl();
  if (!base) {
    return answer(503, 'Drafts are not turned on for this copy of Builtiz yet. Nothing was saved.');
  }

  const headers = new Headers({ accept: 'application/json' });
  const secret = process.env.PROXY_SECRET;
  if (secret) headers.set('x-builtiz-proxy-secret', secret);
  if (hasBody) headers.set('content-type', 'application/json');

  const target = new URL(`/api/drafts${id ? `/${id}` : ''}${restoring ? '/restore' : ''}`, base);
  // The list takes search words and a page mark. No other part of the address is passed on.
  if (!id && request.method === 'GET') {
    for (const name of ['q', 'after']) {
      const value = request.nextUrl.searchParams.get(name);
      if (value) target.searchParams.set(name, value);
    }
  }

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(hasBody ? { body: await request.text() } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(upstream.status === 204 ? null : await upstream.text(), {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return answer(502, 'Builtiz did not answer in time. Try again in 1 minute.');
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };
