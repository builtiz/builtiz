import type { Metadata } from 'next';
import { Figtree, Fredoka, IBM_Plex_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { SiteBar } from '@/components/site/site-bar';
import { SiteAnalytics } from '@/components/site/site-analytics';
import { SiteFooter } from '@/components/site/site-footer';
import { emailListOpen, phaseFrom } from '@/lib/site-claims';
import { sitemapPaths } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';

/**
 * The public pages (builtiz.com). They live at the inner address `/site` (lib/site-host.ts), because the app already
 * answers `/`; on the site host `proxy.ts` reads every address inside it. Static, with no session code: nothing
 * here asks who is signed in.
 */
const site = readSiteSettings(process.env);

/**
 * The brand's type, on the public pages only (brand direction D, 7 Dec 2026; the app keeps Schibsted Grotesk):
 * Fredoka for headings and buttons, Figtree for text, IBM Plex Mono for numbers. All SIL Open Font License, served
 * from the site's own address like the app's font, so no browser calls a font service.
 */
const display = Fredoka({ subsets: ['latin'], weight: ['600'], display: 'swap', variable: '--font-fredoka' });
const text = Figtree({ subsets: ['latin'], display: 'swap', variable: '--font-figtree' });
const numbers = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], display: 'swap', variable: '--font-plex-mono', preload: false });

export const metadata: Metadata = {
  // Links and previews name the site's own address, never the inner one.
  metadataBase: site.siteHost ? new URL(`https://${site.siteHost}`) : undefined,
};

/** The app's sign-in, on the app's host when it has one. */
const signInHref = `${site.appUrl ?? ''}/sign-in`;

/**
 * Before launch the bar holds "Email me at launch", which leads to the form on the home page: only once that form
 * takes addresses, which is once the privacy page exists (lib/site-pages.ts `emailListOpen`).
 */
const launch = phaseFrom(process.env.SIGNUPS) === 'prelaunch' && emailListOpen();

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div data-site="" className={`${display.variable} ${text.variable} ${numbers.variable} flex min-h-dvh flex-col font-site`}>
      <SiteBar signInHref={signInHref} launch={launch} />
      <main id="main" className="mx-auto w-full max-w-site flex-1 px-4 sm:px-6">
        {children}
      </main>
      <SiteFooter signInHref={signInHref} />
      <SiteAnalytics pages={sitemapPaths()} />
    </div>
  );
}
