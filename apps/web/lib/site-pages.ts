/**
 * The site's own pages, kept apart from lib/site-claims.ts because this file imports nothing: next.config.ts loads
 * lib/site-host.ts, which reads `emailListOpen`, before the packages it would need are built.
 */

/**
 * The public pages that exist. The bar and the footer link only to these, so no link ever leads to a missing page.
 * Each later page adds its line, at its own address on the site host, in the pull request that builds it.
 */
export const SITE_PAGES: { href: string; label: string; group: 'builtiz' | 'legal' }[] = [];

/** The privacy page's address on the site host, once pull request 2 adds it to `SITE_PAGES`. */
export const PRIVACY_HREF = '/privacy';

/**
 * Whether "Email me at launch" takes addresses: only once the privacy page exists (decided 25 Nov, held to on 26 Nov
 * when the site went live). Until then the home page shows no form and no button to it, and the proxy passes on no
 * call that saves an address (lib/proxy-rules.ts, lib/site-host.ts). Pull request 2 opens it by adding the page.
 */
export function emailListOpen(pages: ReadonlyArray<{ href: string }> = SITE_PAGES): boolean {
  return pages.some((page) => page.href === PRIVACY_HREF);
}
