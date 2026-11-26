import { NextResponse, type NextRequest } from 'next/server';
import { hostPlan, readSiteSettings } from './lib/site-host';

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
  const plan = hostPlan({ ...settings, host: request.headers.get('host'), pathname, search });

  switch (plan.kind) {
    case 'rewrite': {
      const url = request.nextUrl.clone();
      url.pathname = plan.path;
      url.search = plan.search;
      return NextResponse.rewrite(url);
    }
    case 'redirect':
      // 308 keeps the method, so nothing posted to the wrong host is turned into a GET.
      return NextResponse.redirect(plan.url, 308);
    case 'not-found': {
      const url = request.nextUrl.clone();
      url.pathname = NO_PAGE;
      url.search = '';
      return NextResponse.rewrite(url);
    }
    case 'next': {
      const response = NextResponse.next();
      if (plan.noindex) response.headers.set('x-robots-tag', 'noindex');
      return response;
    }
  }
}

export const config = {
  // Everything but the build's own files: those are the same on every host and carry no page.
  matcher: ['/((?!_next/static|_next/image).*)'],
};
