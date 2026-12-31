/**
 * Every public page drawn on a day, in one list (the 13 Dec site audit found the bar, the footer, the sitemap and the
 * search fields each joining the lists by hand): home, then the network part (its list, then a page per live network),
 * the assistant part (its list, then a page per assistant shown that day), then the site's own pages
 * (lib/site-pages.ts). The sitemap and the analytics list are its addresses (lib/site-crawl.ts), the bar its list pages
 * and pricing (`barLinks`), the footer its groups (`footerGroups`), and every page's title and description its
 * `seo` (`pageMetadata`).
 *
 * Read on the server only: at build, and at each redraw, since an assistant hides 90 days after its test
 * (lib/site-assistants.ts), so it is a function of the day, never a constant. No browser code imports it: the bar's
 * links get their places from the server (`SiteBar`), and lib/site-bar.ts holds no list.
 */
import type { Metadata } from 'next';
import type { Network } from '@builtiz/connectors/rules';
import { isMcpAddress } from './assistant-step';
import { ASSISTANTS_HREF, assistantHref, shownAssistants, type Assistant } from './site-assistants';
import { NETWORKS_HREF, networkPages, type ShownNetworkPage } from './site-networks';
import { SITE_PAGES, type OwnPage } from './site-pages';
import { assistantSeo, metadataOf, SITE_SEO, type PageSeo, type SitePath } from './site-seo';

export type SiteGroup = 'home' | 'networks' | 'assistants' | OwnPage['group'];

export interface SitePage {
  /** Its one address on the site's host. */
  href: string;
  group: SiteGroup;
  /** Its words in a list of links (the bar, the footer); a list page's also heads its group in the footer. */
  label: string;
  /** A list page's own link in the footer and on the home page: "All networks". */
  all?: string;
  /** The mark before its name in the footer: the network's, or the assistant's maker's logo. */
  mark?: { network: Network } | { assistant: string };
  /** A network in review: in the sitemap and on /networks, where its row says so, and left out of the footer. */
  inReview?: true;
  /** Its title and description (lib/site-seo.ts). */
  seo: PageSeo;
}

/** The lists the map is made from: today's, or a test's. */
export interface SiteLists {
  networks: readonly (Pick<ShownNetworkPage, 'href' | 'name' | 'slug'> & { inReview?: boolean })[];
  assistants: readonly Pick<Assistant, 'id' | 'name'>[];
  pages: readonly OwnPage[];
}

/** A hand-written page's search fields; a page drawn without them stops the build. */
function seoOf(href: string): PageSeo {
  const seo = (SITE_SEO as Record<string, PageSeo>)[href];
  if (!seo) throw new Error(`The page ${href} has no title or description in lib/site-seo.ts (SITE_SEO).`);
  return seo;
}

/** Every page drawn on `day`, in the sitemap's order. Two pages at one address stop the build. */
export function siteMap(day: Date = new Date(), lists?: Partial<SiteLists>): SitePage[] {
  const networks = lists?.networks ?? networkPages();
  // When a site host is configured APP_URL is valid. An explicit override must also be a usable MCP address.
  const override = process.env.NEXT_PUBLIC_MCP_URL?.trim();
  const assistants = override && !isMcpAddress(override) ? [] : (lists?.assistants ?? shownAssistants(day));
  const pages = lists?.pages ?? SITE_PAGES;
  const map: SitePage[] = [
    { href: '/', group: 'home', label: 'Home', seo: seoOf('/') },
    // A list page only while it has a page to list, so no link ever leads to a missing page.
    ...(networks.length > 0
      ? [
          { href: NETWORKS_HREF, group: 'networks', label: 'Networks', all: 'All networks', seo: seoOf(NETWORKS_HREF) } as const,
          ...networks.map((page): SitePage => ({ href: page.href, group: 'networks', label: page.name, mark: { network: page.slug }, seo: seoOf(page.href), ...(page.inReview ? { inReview: true as const } : {}) })),
        ]
      : []),
    // The general MCP guide works independently of the latest named compatibility checks.
    { href: ASSISTANTS_HREF, group: 'assistants', label: 'AI assistants', all: 'All assistants', seo: seoOf(ASSISTANTS_HREF) },
    ...assistants.map((one): SitePage => ({ href: assistantHref(one), group: 'assistants', label: one.name, mark: { assistant: one.id }, seo: assistantSeo(one.name) })),
    ...pages.map((page): SitePage => ({ href: page.href, group: page.group, label: page.label, seo: seoOf(page.href) })),
  ];
  const seen = new Set<string>();
  for (const page of map) {
    if (seen.has(page.href)) throw new Error(`Two public pages are listed at ${page.href}.`);
    seen.add(page.href);
  }
  return map;
}

/** Every page's address, home first: what the sitemap lists and the only addresses the analytics counts. */
export function sitemapPaths(day: Date = new Date(), lists?: Partial<SiteLists>): string[] {
  return siteMap(day, lists).map((page) => page.href);
}

/**
 * The links at the right of the site's top bar, in order: each list page ("Networks", then "AI assistants"), then the site's own pages under Builtiz, never a legal page or a free tool, which only the footer lists.
 * The order Networks, AI assistants, Pricing, Docs is Register 10 Dec, 1 (docs/site-guide.md, "Navigation").
 */
export function barLinks(map: readonly SitePage[] = siteMap()): { href: string; label: string }[] {
  return map.filter((page) => page.all !== undefined || (page.group === 'builtiz' && ['/pricing', '/tour', '/compare'].includes(page.href))).map(({ href, label }) => ({ href, label }));
}

/** One link in the footer, with its mark when it is a network's or an assistant's page. */
export interface FooterLink {
  href: string;
  label: string;
  mark?: SitePage['mark'];
}

/**
 * The footer's groups, each under its heading: Builtiz (the site's own pages; the footer adds Sign in, on the app's
 * host), Networks and AI assistants (the list as "All networks", then each page, Register 10 Dec, 6), Free tools,
 * Docs (the self-host page and the changelog, once a release is out), Support and Legal. A group with no page is left out, but Builtiz, which always holds Sign in.
 */
export function footerGroups(map: readonly SitePage[] = siteMap()): { title: string; links: FooterLink[] }[] {
  const link = (page: SitePage): FooterLink => ({ href: page.href, label: page.label, ...(page.mark ? { mark: page.mark } : {}) });
  const part = (group: 'networks' | 'assistants') => {
    // A network in review is not listed among the networks Builtiz posts to (decision 1A, 14 Dec 2026).
    const [list, ...pages] = map.filter((page) => page.group === group && !page.inReview);
    return list ? { title: list.label, links: [{ href: list.href, label: list.all ?? list.label }, ...pages.map(link)] } : null;
  };
  const own = (group: 'docs' | 'support' | 'tools' | 'legal', title: string) => ({ title, links: map.filter((page) => page.group === group).map(link) });
  return [{ title: 'Builtiz', links: map.filter((page) => page.group === 'builtiz').map(link) }, part('networks'), part('assistants'), own('tools', 'Free tools'), own('docs', 'Docs'), own('support', 'Support'), own('legal', 'Legal')].filter(
    (group): group is { title: string; links: FooterLink[] } => group !== null && (group.title === 'Builtiz' || group.links.length > 0),
  );
}

/**
 * A page's metadata, from its line in the map: its title and description, its one address, and its link card. A page
 * not drawn on `day` (a named assistant whose test lapsed) has none: it answers the site's
 * not-found, which brings its own.
 */
export function pageMetadata(href: SitePath | `/networks/${string}` | `/assistants/${string}`, day: Date = new Date(), lists?: Partial<SiteLists>): Metadata {
  const page = siteMap(day, lists).find((one) => one.href === href);
  return page ? metadataOf(page.href, page.seo) : {};
}
