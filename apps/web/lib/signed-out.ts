/**
 * A signed-out page load of the app goes straight to sign-in, from the proxy, before any of the app's code is sent.
 * Without this the browser loads the whole app, asks the API who is signed in (`/api/me`, 401), and only then moves
 * to sign-in: 0.87 s against 0.25 to 0.64 s for opening sign-in itself (measured on the hosted copy, 26 Nov).
 *
 * Only the absence of a sign-in cookie is read here; the proxy cannot tell a live cookie from a stale one. A browser
 * that sends one is left to the app, which checks it with the API as before (`components/session-gate.tsx`). The
 * rule acts on whole page loads only (`isPageLoad`), never on the app moving inside itself, so a sign-in that runs
 * out while the app is open still gets the app's own "sign in again" dialog, and nothing can loop.
 */

/**
 * Every top-level route of the signed-in app (`app/(app)`); `''` is `/`. A test reads the app's folders, so a new
 * route that is not listed here fails the tests.
 */
export const SIGNED_IN_ROUTES = ['', 'analytics', 'approvals', 'calendar', 'dashboard', 'drafts', 'settings', 'social-accounts', 'week'] as const;

const SIGNED_IN_ROUTE_SET: ReadonlySet<string> = new Set(SIGNED_IN_ROUTES);

/**
 * The cookie the API sets on sign-in (`cookiePrefix: 'builtiz'` in `apps/api/src/sign-in/auth.ts`). On a secure
 * address the library adds `__Secure-` before it.
 */
const SESSION_COOKIE = /^(__Secure-)?builtiz\.session_token$/;

export function hasSessionCookie(names: Iterable<string>): boolean {
  for (const name of names) if (SESSION_COOKIE.test(name)) return true;
  return false;
}

interface HeaderReader {
  get(name: string): string | null;
}

/**
 * A whole page asked by the browser: not the app moving inside itself, a prefetch, an action or a call. Next takes
 * its own `rsc` and prefetch headers off before the proxy runs, so in the proxy the browser's `sec-fetch-dest` is
 * what tells them apart: `document` for a page, `empty` for the app's own requests. The other headers are read in
 * case a later Next passes them on.
 */
export function isPageLoad(method: string, headers: HeaderReader): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (headers.get('rsc') !== null || headers.get('next-router-prefetch') !== null || headers.get('next-action') !== null) return false;
  if (headers.get('purpose') === 'prefetch' || headers.get('sec-purpose')?.includes('prefetch')) return false;
  const dest = headers.get('sec-fetch-dest');
  if (dest !== null) return dest === 'document';
  // No fetch headers: an older Safari, or any browser on a plain-http address that is not this machine (a self-hosted
  // copy on a home network). A page load still asks for HTML; the app's own requests ask for `*/*`.
  return headers.get('accept')?.includes('text/html') ?? false;
}

/** The route's first part exactly as the address has it (routes are case-sensitive), and `''` only for `/` itself. */
function routeOf(pathname: string): string {
  return pathname === '/' ? '' : (pathname.split('/')[1] ?? '') || '\0';
}

/**
 * Where a signed-out page load of the signed-in app goes instead, or `null` to answer as usual. Back to the same
 * place afterwards, as the app itself does; `/` goes to sign-in with nowhere to come back to.
 */
export function signInRedirect(input: { method: string; pathname: string; search: string; headers: HeaderReader; cookieNames: Iterable<string> }): string | null {
  const { method, pathname, search, headers, cookieNames } = input;
  if (!SIGNED_IN_ROUTE_SET.has(routeOf(pathname))) return null;
  if (!isPageLoad(method, headers) || hasSessionCookie(cookieNames)) return null;
  const here = `${pathname}${search}`;
  return here === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(here)}`;
}
