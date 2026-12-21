/**
 * The rules of the site's top bar (`SiteBar`), apart from which places it holds (`footerGroups` in lib/site-map.ts).
 * The bar's links read this file in the browser, so it imports only the inner address from lib/site-host.ts, never
 * the lists of networks or assistants (measured 10 Dec: no list of pages or routes reaches the site's browser code).
 */
import { SITE_PREFIX } from './site-host';

/**
 * Whether a bar link is the place the visitor is in: `'page'` on the page itself (`/networks`), `'true'` on a page
 * inside it (`/networks/bluesky` for Networks), for `aria-current`. The server draws the pages at their inner address
 * (`/site/networks`) and the browser shows the site's own (`/networks`); both give the same answer, so the server's
 * page and the browser's agree.
 */
export function currentPlace(path: string, href: string): 'page' | 'true' | undefined {
  const inner = path === SITE_PREFIX || path.startsWith(`${SITE_PREFIX}/`) ? path.slice(SITE_PREFIX.length) || '/' : path;
  const here = inner.length > 1 ? inner.replace(/\/+$/, '') : inner;
  if (here === href) return 'page';
  if (here.startsWith(`${href}/`)) return 'true';
  return undefined;
}
