import { NextResponse, type NextRequest } from 'next/server';
import { hasSessionCookie, signInRedirect } from './lib/signed-out';
import { hostPlan, readSiteSettings, type HostPlan } from './lib/site-host';

/**
 * Which host answers what (Next 16's proxy, run before every page and call). The rules, with their tests, are in
 * `lib/site-host.ts`; this file only does what they say. Not to be confused with `app/api/[[...path]]/route.ts`
 * and `lib/proxy-rules.ts`, which pass the browser's calls on to the API and are unchanged by this file.
 *
 * `SITE_HOST` and `APP_URL` are read once. `next.config.ts` checks them at build, so a wrong value stops the build
 * before it can reach this file.
 */
const settings = readSiteSettings(process.env);

/** An address no route answers, so the app's own not-found page draws, with a 404. */
const NO_PAGE = '/_no-page';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const cookieNames = request.cookies.getAll().map((cookie) => cookie.name);
  const signedOutRead = (request.method === 'GET' || request.method === 'HEAD') && !hasSessionCookie(cookieNames);
  const plan = hostPlan({ ...settings, host: request.headers.get('host'), pathname, search, signedOutRead });
  const response = answer(request, plan);
  // With a site, one address answers differently per host: a cache in front must keep the hosts apart. Next sets its
  // own Vary on pages, so this stays on redirects and API answers only; Vercel's cache keys on the host anyway.
  if (settings.siteHost) response.headers.append('vary', 'host');
  return response;
}

function answer(request: NextRequest, plan: HostPlan): NextResponse {
  switch (plan.kind) {
    case 'rewrite': {
      const url = request.nextUrl.clone();
      url.pathname = plan.path;
      url.search = plan.search;
      const response = NextResponse.rewrite(url);
      if (plan.noindex) response.headers.set('x-robots-tag', 'noindex');
      return response;
    }
    case 'redirect':
      // 308 keeps the method, so nothing posted to the wrong host is turned into a GET.
      return NextResponse.redirect(plan.url, 308);
    case 'not-found': {
      const url = request.nextUrl.clone();
      url.pathname = NO_PAGE;
      url.search = '';
      const response = NextResponse.rewrite(url);
      if (settings.siteHost) response.headers.set('x-robots-tag', 'noindex');
      return response;
    }
    case 'next': {
      // A signed-out page load of the app goes to sign-in from here, before the app's code is sent (lib/signed-out.ts).
      const signIn = signInRedirect({
        method: request.method,
        pathname: request.nextUrl.pathname,
        search: request.nextUrl.search,
        headers: request.headers,
        cookieNames: request.cookies.getAll().map((cookie) => cookie.name),
      });
      if (signIn) {
        // 307, never cached: once the person signs in, the same address must open the app, not this redirect.
        const redirect = NextResponse.redirect(new URL(signIn, request.url), 307);
        redirect.headers.set('cache-control', 'no-store');
        if (plan.noindex) redirect.headers.set('x-robots-tag', 'noindex');
        return redirect;
      }
      const response = NextResponse.next();
      if (plan.noindex) response.headers.set('x-robots-tag', 'noindex');
      return response;
    }
  }
}

export const config = {
  // Everything but the build's own files and the tab's icons (`icon.svg`, and `favicon.ico` for browsers and tools that
  // ask for it by name): those are the same on every host and carry no page.
  matcher: ['/((?!_next/static|_next/image|icon\\.svg$|favicon\\.ico$).*)'],
};
