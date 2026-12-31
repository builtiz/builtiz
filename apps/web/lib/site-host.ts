/**
 * Which host answers what, as plain rules with tests. `proxy.ts` only does what these say.
 *
 * One web app serves two hosts on the hosted copy: the public pages on `SITE_HOST` (builtiz.com) and the app
 * everywhere else (app.builtiz.com). The public pages live under one inner address, `/site`, in `app/(site)`,
 * because the app already answers `/` (Write). On the site host every address is read inside `/site`, except the
 * app's own routes, which go to the app, and the site's own calls to the API (`siteApiPaths`). The app's host
 * shows its own public welcome at the root when signed out. The inner `/site` address stays unreachable directly.
 * With `SITE_HOST` unset (a self-hosted copy) there is no site: the app alone, as before.
 */

/** The inner address the public pages live under. Never reachable at this address on any host. */
import { emailListOpen } from './site-pages';

export const SITE_PREFIX = '/site';

/**
 * Every top-level route of the app (`app/(app)` and `app/(sign-in)`). On the site host these go to the app.
 * A test reads the app's folders, so a new route that is not listed here fails the tests.
 */
export const APP_ROUTES = [
  'analytics',
  'approvals',
  'assistants',
  'calendar',
  'check-email',
  'choose-password',
  'create-account',
  'dashboard',
  'drafts',
  'forgot-password',
  'new-password',
  'pay',
  'set-up',
  'settings',
  'sign-in',
  'social-accounts',
  'undo',
  'week',
  'welcome',
] as const;

const APP_ROUTE_SET: ReadonlySet<string> = new Set(APP_ROUTES);

/**
 * Top-level names that both the app and the site answer under. The app keeps the sub-addresses listed here (the page
 * where a person allows an AI assistant, `/assistants/allow`, and a terminal's code, `/assistants/code`, on the app's host); on the site host every other address
 * under the name is the site's: `/assistants` is the site's list of AI assistants (docs/site-guide.md, "AI
 * assistants"), which answers the site's not-found while it is hidden.
 */
export const SHARED_ROUTES: Readonly<Record<string, readonly string[]>> = {
  assistants: ['allow', 'code'],
};

/**
 * The parts of a path, decoded once and in lower case, so `/%73ite`, `/SITE` and `/%73ite%2Fx` are read as `site` (then
 * `x`). The whole path is decoded before it is split, so every part is read the same way. A path that cannot be
 * decoded as a whole has each part decoded on its own; a part that cannot be decoded is kept as written, and is not
 * any name this app knows.
 */
function pathParts(pathname: string): string[] {
  const decodeOne = (part: string) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  };
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname.split('/').map(decodeOne).join('/');
  }
  return decoded.toLowerCase().split('/');
}

/**
 * Files that are the same on every host and carry no page: the brand's files in public/brand (the link preview, the
 * wordmark, the icon) and the phone's home-screen icon. The site host serves them as they are, never under `/site`.
 */
export function isBrandFile(pathname: string): boolean {
  return pathname === '/apple-icon.png' || /^\/brand\/story\/[a-z-]+\.(svg|webp)$/.test(pathname) || /^\/brand\/[\w-]+(\.[\w-]+)+$/.test(pathname);
}

/**
 * Top-level addresses that are not pages: what an AI assistant's own server calls (`lib/assistant-forward.ts`). They
 * answer on the app's host; on the site host they are not found, like any address the site does not have.
 */
export const SERVER_ROUTES = ['mcp', '.well-known'] as const;

/**
 * The calls the site's own pages make to the API, passed on to the web app's proxy on the site host, by their exact
 * address. Every other `/api` address there gets the site's not-found: the app's calls belong to the app's host.
 */
export function siteApiPaths(emailList: boolean = emailListOpen()): string[] {
  // "Email me at launch" saves an address only once the privacy page exists (lib/site-pages.ts `emailListOpen`). The
  // Mastodon lookup (lib/site-tools.ts) saves nothing a visitor types, so it needs no such wait.
  return [...(emailList ? ['/api/early-access'] : []), '/api/tools/mastodon-limit'];
}

export interface SiteSettings {
  /** The site's host name, lower case, or `null` when this copy has no site. */
  siteHost: string | null;
  /** The app's own address, with no path: where the site host sends the app's routes. Set whenever `siteHost` is. */
  appUrl: string | null;
}

export type HostPlan =
  /** Answer as usual. `noindex`: tell search engines not to list it (the app's host, while a site host exists). */
  | { kind: 'next'; noindex: boolean }
  /** Answer from the site's inner address. */
  | { kind: 'rewrite'; path: string; search: string; noindex?: boolean }
  /** Send the browser to the app's host. */
  | { kind: 'redirect'; url: string }
  /** Answer that nothing is here. */
  | { kind: 'not-found' };

/** The host name of a `Host` header: lower case, with no port and no final dot. */
export function hostName(host: string): string {
  let name = host.trim().toLowerCase();
  if (name.startsWith('[')) name = name.slice(0, name.indexOf(']') + 1);
  else name = name.replace(/:\d*$/, '');
  return name.replace(/\.$/, '');
}

export function sameHost(host: string | null, siteHost: string): boolean {
  return Boolean(host) && hostName(host as string) === siteHost;
}

/**
 * A link to the public app root may carry standard campaign attribution. Only those keys can
 * be ignored for the welcome page. App destinations and any unrecognized query stay intact.
 */
const CAMPAIGN_KEYS: ReadonlySet<string> = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_term', 'utm_content',
  'gclid', 'dclid', 'fbclid', 'msclkid',
]);

function welcomeSearch(search: string): boolean {
  return Array.from(new URLSearchParams(search).keys()).every((key) => CAMPAIGN_KEYS.has(key));
}

export function hostPlan(input: SiteSettings & { host: string | null; pathname: string; search: string; emailList?: boolean; signedOutRead?: boolean }): HostPlan {
  const { siteHost, appUrl, host, pathname, search, emailList = emailListOpen(), signedOutRead = false } = input;
  const parts = pathParts(pathname);
  const first = parts[1] ?? '';
  const isSiteHost = siteHost !== null && sameHost(host, siteHost);

  // Paddle transaction links are issued for the app host. Keep their query off marketing redirects.
  if (first === 'pay' && siteHost !== null && (isSiteHost || sameHost(host, `www.${siteHost}`))) {
    return { kind: 'not-found' };
  }

  // `www.` before the site host is the site too: send it to the site itself, so it never serves the app.
  if (siteHost !== null && appUrl && sameHost(host, `www.${siteHost}`)) {
    return { kind: 'redirect', url: `${new URL(appUrl).protocol}//${siteHost}${pathname}${search}` };
  }

  if (!isSiteHost) {
    if (first === SITE_PREFIX.slice(1)) return { kind: 'not-found' };
    // App links such as /?view=failed return to that view after sign-in, even with campaign attribution.
    if (siteHost !== null && appUrl && signedOutRead && pathname === '/' && welcomeSearch(search) && sameHost(host, hostName(new URL(appUrl).host))) {
      return { kind: 'rewrite', path: '/welcome', search: '', noindex: true };
    }
    return { kind: 'next', noindex: siteHost !== null };
  }

  if (siteApiPaths(emailList).includes(pathname) || isBrandFile(pathname)) return { kind: 'next', noindex: false };
  // Own names only: `constructor` or `__proto__` must read as no shared name, not as Object's own.
  const shared = Object.hasOwn(SHARED_ROUTES, first) ? SHARED_ROUTES[first] : undefined;
  const theSites = shared !== undefined && !shared.includes(parts[2] ?? '');
  if (APP_ROUTE_SET.has(first) && appUrl && !theSites) return { kind: 'redirect', url: `${appUrl}${pathname}${search}` };
  return { kind: 'rewrite', path: pathname === '/' ? SITE_PREFIX : `${SITE_PREFIX}${pathname}`, search };
}

/** Reads `SITE_HOST` and `APP_URL`. A site host without an app address to send the app's routes to is refused. */
export function readSiteSettings(env: Record<string, string | undefined>): SiteSettings {
  const raw = env.SITE_HOST?.trim();
  if (!raw) return { siteHost: null, appUrl: null };
  if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(raw)) {
    throw new Error('SITE_HOST must be a host name with no scheme or path, such as builtiz.com.');
  }
  const siteHost = hostName(raw);
  const appUrl = env.APP_URL?.trim();
  if (!appUrl || !/^https?:\/\/[^/]+$/.test(appUrl)) {
    throw new Error("APP_URL must be set to the app's address with no path, such as https://app.builtiz.com, when SITE_HOST is set.");
  }
  const app = new URL(appUrl);
  if (hostName(app.host) === siteHost) {
    throw new Error('APP_URL must be another host than SITE_HOST: the site host sends the app routes to APP_URL.');
  }
  return { siteHost, appUrl: app.origin };
}

/**
 * The public site's own address (`https://builtiz.com`), with the app's scheme and any port, or `null` when this
 * copy has no site. The app links its legal pages here: create account, sign in, and the account menu.
 */
export function siteAddress(env: Record<string, string | undefined>): string | null {
  const { siteHost, appUrl } = readSiteSettings(env);
  if (!siteHost || !appUrl) return null;
  return `${new URL(appUrl).protocol}//${(env.SITE_HOST ?? '').trim().toLowerCase().replace(/\.$/, '')}`;
}
