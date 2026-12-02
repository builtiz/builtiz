/**
 * The search fields of every public page (docs/site-guide.md, "Search fields"): its title, its description, its one
 * address, and the link-card tags built from them. A page reads its metadata from `pageMetadata`, so a test
 * (site-seo.test.ts) reads every page's words in one place. Imports nothing from the app, like lib/site-pages.ts.
 *
 * The link card has no image yet: the image waits for the brand kit and Chintan's look at it, so `og:image` is not
 * drawn and the X card is the small kind (`summary`), which needs none.
 */
import type { Metadata } from 'next';
import { SITE_PAGES } from './site-pages';

export const SITE_NAME = 'Builtiz';

/** The template every title but the home page's goes through (app/layout.tsx). */
export const TITLE_TEMPLATE = '%s, Builtiz';

/** Where search results usually cut a title and a description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

export interface PageSeo {
  /** The page's own words; the template adds ", Builtiz". The home page's is set whole (`whole`). */
  title: string;
  whole?: boolean;
  description: string;
}

/** Every public page, by its address on the site host. A page that is not here has no metadata to read. */
export const SITE_SEO = {
  '/': {
    title: 'Builtiz: the post scheduler for solo builders',
    whole: true,
    description:
      'A post scheduler for one person who ships a product. Write a post once, see how each network shows it, and Builtiz posts it at the time you choose.',
  },
  '/privacy': {
    title: 'Privacy policy',
    description: 'What Builtiz keeps about you, why, who else sees it, how long it stays, and how to delete it.',
  },
  '/data-deletion': {
    title: 'Delete your Builtiz data',
    description: 'How to delete your Builtiz account and everything in it, how long it takes, and what stays.',
  },
  '/terms': {
    title: 'Terms of service',
    description: 'The agreement between you and Builtiz: your account, your posts, the networks, payment, and ending it.',
  },
  '/refunds': {
    title: 'Refund policy',
    description: 'A full refund within 14 days of your first payment for a Builtiz plan.',
  },
} as const satisfies Record<string, PageSeo>;

export type SitePath = keyof typeof SITE_SEO;

/** The addresses the site has, home first: what the sitemap lists. Every one is drawn today. */
export function sitePaths(pages: ReadonlyArray<{ href: string }> = SITE_PAGES): string[] {
  return ['/', ...pages.map((page) => page.href)];
}

/** The title as a search result and a link card show it. */
export function fullTitle(seo: PageSeo): string {
  return seo.whole ? seo.title : TITLE_TEMPLATE.replace('%s', seo.title);
}

/**
 * A page's metadata: title, description, its one address on builtiz.com, and the Open Graph and X card tags. The
 * addresses are relative: the site's layout sets `metadataBase` to the site's own host, never the inner `/site`.
 */
export function pageMetadata(path: SitePath): Metadata {
  const seo: PageSeo = SITE_SEO[path];
  const title = fullTitle(seo);
  return {
    title: seo.whole ? { absolute: seo.title } : seo.title,
    description: seo.description,
    alternates: { canonical: path },
    openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_US', url: path, title, description: seo.description },
    twitter: { card: 'summary', title, description: seo.description },
  };
}
