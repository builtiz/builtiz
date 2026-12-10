/**
 * The rules of the site's top bar (`SiteBar`), apart from which places it holds (`barLinks` in lib/site-networks.ts).
 * The bar's links read this file in the browser, so it imports only the inner address: never the lists of pages.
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

/**
 * Below 768 px the bar's places sit in a row under the bar, and a Menu button joins the row only with a fifth place
 * (Register 10 Dec, 2): four fit the row, scrolling sideways on the narrowest phones. Nothing draws the Menu yet,
 * since the bar has fewer places; a test fails once `barLinks()` reaches five, so the fifth place brings the Menu.
 */
export const BAR_MENU_AT = 5;

/** Whether the phone's row needs the Menu button beside it. */
export function barMenu(places: readonly unknown[]): boolean {
  return places.length >= BAR_MENU_AT;
}
