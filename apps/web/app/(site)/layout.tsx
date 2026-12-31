import type { Metadata } from 'next';
import { Figtree, Fredoka } from 'next/font/google';
import type { ReactNode } from 'react';
import css from './site-actions.module.css';
import { SiteBar } from '@/components/site/site-bar';
import { SiteAnalytics } from '@/components/site/site-analytics';
import { SiteFooter } from '@/components/site/site-footer';
import { emailListOpen, phaseFrom } from '@/lib/site-claims';
import { sitemapPaths } from '@/lib/site-map';
import { readSiteSettings } from '@/lib/site-host';
import { SITE_NAME, TITLE_TEMPLATE } from '@/lib/site-seo';

/**
 * The public pages (builtiz.com). They live at the inner address `/site` (lib/site-host.ts), because the app already
 * answers `/`; on the site host `proxy.ts` reads every address inside it. Static, with no session code: nothing
 * here asks who is signed in.
 */
const site = readSiteSettings(process.env);

/**
 * Every public page is redrawn (ISR) on the first visit more than a day after its last drawing: that visit still gets
 * the old page, and the next one gets the new. The AI assistant pages, their row in the footer and the sitemap depend
 * on today's date in UTC (lib/site-assistants.ts, 90 days after a test), so a lapsed test is hidden from the first
 * visit after that redraw, with no new build. Next uses the lowest `revalidate` of a route's layouts
 * and page, so this holds for every page under it.
 */
export const revalidate = 86400;

/**
 * The brand's type, on the public pages only (brand direction D, 7 Dec 2026; the app keeps Schibsted Grotesk):
 * Fredoka for headings and buttons, Figtree for text, IBM Plex Mono for numbers (only the home page has numbers, so it
 * loads that one: components/site/numbers-font.ts). All SIL Open Font License, served from the site's own address like
 * the app's font, so no browser calls a font service.
 */
const display = Fredoka({ subsets: ['latin'], weight: ['600'], display: 'swap', variable: '--font-fredoka' });
const text = Figtree({ subsets: ['latin'], display: 'swap', variable: '--font-figtree' });

export const metadata: Metadata = {
  // Links and previews name the site's own address, never the inner one.
  metadataBase: site.siteHost ? new URL(`https://${site.siteHost}`) : undefined,
  // Every page's title through the one template its link card uses too (lib/site-seo.ts `fullTitle`), so the two never
  // differ; a title set whole (the home page's, or one that names Builtiz) passes it.
  title: { default: SITE_NAME, template: TITLE_TEMPLATE },
};

/** The app's sign-in, on the app's host when it has one. */
const signInHref = `${site.appUrl ?? ''}/sign-in`;

/**
 * Before launch the bar holds "Email me at launch", which leads to the form on the home page: only once that form
 * takes addresses, which is once the privacy page exists (lib/site-pages.ts `emailListOpen`).
 * With open registration, send visitors to the configured app directly. A standalone install has no public site.
 */
const phase = phaseFrom(process.env.SIGNUPS);
const launch = phase === 'prelaunch' && emailListOpen();
const startHref = phase === 'open' && site.appUrl ? `${site.appUrl}/create-account` : null;

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div data-site="" className={`${display.variable} ${text.variable} flex min-h-dvh flex-col font-site`}>
      <SiteBar signInHref={signInHref} launch={launch} startHref={startHref} />
      <main id="main" className={`mx-auto w-full max-w-site flex-1 px-4 sm:px-6 ${launch || startHref ? css.withEntry : ''}`}>
        {children}
      </main>
      <SiteFooter />
      <SiteAnalytics pages={sitemapPaths()} />
    </div>
  );
}
