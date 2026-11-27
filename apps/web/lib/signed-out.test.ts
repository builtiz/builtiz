import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasSessionCookie, isPageLoad, SIGNED_IN_ROUTES, signInRedirect } from './signed-out';

/** A page load from the address bar or a link: what a browser sends for a whole new page. */
const PAGE = { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' };

function headers(values: Record<string, string> = PAGE): { get(name: string): string | null } {
  const lower = Object.fromEntries(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name) => lower[name.toLowerCase()] ?? null };
}

function redirect(pathname: string, options: { search?: string; method?: string; cookies?: string[]; headers?: Record<string, string> } = {}) {
  return signInRedirect({
    method: options.method ?? 'GET',
    pathname,
    search: options.search ?? '',
    headers: headers(options.headers),
    cookieNames: options.cookies ?? [],
  });
}

describe('hasSessionCookie', () => {
  it('sees the sign-in cookie, with or without the prefix a secure address adds', () => {
    expect(hasSessionCookie(['builtiz.session_token'])).toBe(true);
    expect(hasSessionCookie(['__Secure-builtiz.session_token'])).toBe(true);
    expect(hasSessionCookie(['theme', '__Secure-builtiz.session_token'])).toBe(true);
  });

  it('sees no sign-in in other cookies, or in another product’s sign-in cookie', () => {
    expect(hasSessionCookie([])).toBe(false);
    expect(hasSessionCookie(['theme', 'builtiz.session_data'])).toBe(false);
    expect(hasSessionCookie(['better-auth.session_token', 'other.builtiz.session_token', 'builtiz.session_token.0'])).toBe(false);
  });
});

describe('isPageLoad', () => {
  it('is true for a whole page asked by the browser', () => {
    expect(isPageLoad('GET', headers())).toBe(true);
    expect(isPageLoad('HEAD', headers())).toBe(true);
    // An older Safari, or a plain-http address that is not this machine, sends no fetch headers: a page asks for HTML.
    expect(isPageLoad('GET', headers({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }))).toBe(true);
  });

  it('is false without fetch headers unless HTML is asked for, so the app moving inside itself is never taken for a page', () => {
    // Next takes `rsc` off before the proxy runs, so its own requests look like this there.
    expect(isPageLoad('GET', headers({ accept: '*/*' }))).toBe(false);
    expect(isPageLoad('GET', headers({}))).toBe(false);
  });

  it('is false for the app moving inside itself, a prefetch, an action or a call', () => {
    expect(isPageLoad('GET', headers({ ...PAGE, rsc: '1' }))).toBe(false);
    expect(isPageLoad('GET', headers({ 'next-router-prefetch': '1' }))).toBe(false);
    expect(isPageLoad('GET', headers({ purpose: 'prefetch' }))).toBe(false);
    expect(isPageLoad('GET', headers({ 'sec-purpose': 'prefetch' }))).toBe(false);
    expect(isPageLoad('POST', headers({ ...PAGE, 'next-action': 'abc' }))).toBe(false);
    expect(isPageLoad('GET', headers({ 'sec-fetch-dest': 'empty' }))).toBe(false);
    expect(isPageLoad('GET', headers({ 'sec-fetch-dest': 'iframe' }))).toBe(false);
  });
});

describe('signInRedirect', () => {
  it('sends a signed-out page load of the app to sign-in, keeping where it was going', () => {
    expect(redirect('/calendar')).toBe('/sign-in?next=%2Fcalendar');
    expect(redirect('/calendar', { search: '?view=month' })).toBe('/sign-in?next=%2Fcalendar%3Fview%3Dmonth');
    expect(redirect('/drafts/new')).toBe('/sign-in?next=%2Fdrafts%2Fnew');
    expect(redirect('/social-accounts')).toBe('/sign-in?next=%2Fsocial-accounts');
  });

  it('sends the app’s first page to sign-in with nowhere to come back to, as the app does', () => {
    expect(redirect('/')).toBe('/sign-in');
  });

  it('leaves a browser with a sign-in cookie to the app, which checks the cookie itself', () => {
    expect(redirect('/calendar', { cookies: ['__Secure-builtiz.session_token'] })).toBeNull();
    expect(redirect('/', { cookies: ['builtiz.session_token'] })).toBeNull();
  });

  it('never acts on the app moving inside itself, so it can never loop', () => {
    expect(redirect('/calendar', { headers: { rsc: '1' } })).toBeNull();
    expect(redirect('/calendar', { headers: { 'next-router-prefetch': '1', rsc: '1' } })).toBeNull();
  });

  it('leaves the sign-in screens, the calls to the API and everything else alone', () => {
    for (const path of ['/sign-in', '/create-account', '/forgot-password', '/new-password', '/check-email', '/set-up', '/api/me', '/api/auth/callback/google', '/site', '/icon.svg', '/robots.txt', '/no-such-page']) {
      expect(redirect(path), path).toBeNull();
    }
  });

  it('matches a route exactly, as the app does, and `/` only as itself', () => {
    // Routes are case-sensitive: `/Calendar` is the app's not-found, so it is not sent to sign-in first.
    expect(redirect('/Calendar')).toBeNull();
    expect(redirect('/%2Fcalendar')).toBeNull();
    expect(redirect('//calendar')).toBeNull();
  });
});

/** Every top-level address under `app/(app)`, read from its folders. A page in a group's own folder answers `/`. */
function signedInRoutes(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry.startsWith('(') && entry.endsWith(')')) names.push(...signedInRoutes(path));
      else if (!entry.startsWith('_')) names.push(entry);
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(entry)) {
      names.push('');
    }
  }
  return names;
}

describe('the routes that need a sign-in', () => {
  const routes = signedInRoutes(fileURLToPath(new URL('../app/(app)', import.meta.url)));

  it('name every route of the signed-in app, so a new one is never left to the slower path', () => {
    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) expect(SIGNED_IN_ROUTES, `add "${route}" to SIGNED_IN_ROUTES in lib/signed-out.ts`).toContain(route);
  });

  it('name no route the signed-in app does not have', () => {
    for (const route of SIGNED_IN_ROUTES) expect(routes, `"${route}" is no longer a signed-in route`).toContain(route);
  });
});
