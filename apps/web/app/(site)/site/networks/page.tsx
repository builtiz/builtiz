import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/network-mark';
import { ClosedLine } from '@/components/site/closed-line';
import { liveNetworkNames, networksAnswer, reviewLabel, soonAnswer } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { demoNetworks } from '@/lib/site-demo';
import { readSiteSettings } from '@/lib/site-host';
import { networkPages } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, networksStructuredData } from '@/lib/site-structured-data';
import { SiteRow, SiteRows } from '@/components/site/site-row';
import { Question, Questions } from '@/components/site/questions';
import { LEAD } from '@/components/site/site-pieces';

/**
 * The list of networks (builtiz.com/networks, docs/site-guide.md "Networks", picked 7 Dec 2026): one row per live
 * network in the site's order, each to its own page, then a row for each network in review that says so first, then
 * which networks are next. Drawn only while there is a
 * network page to list, so no row ever links to a page that does not exist.
 */
export const metadata: Metadata = pageMetadata('/networks');

const siteHost = readSiteSettings(process.env).siteHost;

export default function NetworksPage() {
  const pages = networkPages();
  if (pages.length === 0) notFound();
  const soon = soonAnswer(
    demoNetworks()
      .filter((one) => one.soon)
      .map((one) => one.name),
  );

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networksStructuredData(siteOrigin(siteHost))) }} /> : null}
      <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
        <header className="max-w-[44rem]">
          <h1 className="text-hero-phone font-extrabold sm:text-hero">Where Builtiz posts</h1>
          <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{networksAnswer(liveNetworkNames())} Each page says how to connect it, and what Builtiz does there.</p>
          <ClosedLine />
        </header>

        <SiteRows className="mt-10 max-w-[48rem] sm:mt-14">
          {pages.map((page) => (
            <SiteRow
              key={page.slug}
              href={page.href}
              mark={
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-card shadow-card">
                  <NetworkIcon network={page.slug} className="size-5" />
                </span>
              }
              name={page.name}
              sub={
                page.inReview ? (
                  <>
                    {/* In ink and semibold, so the row never reads as open beside "Connect … in 3 steps". */}
                    <strong className="font-semibold text-foreground">{reviewLabel(page.slug)}</strong> {page.counts}
                  </>
                ) : (
                  page.counts
                )
              }
              detail={page.title}
            />
          ))}
        </SiteRows>

        {soon ? (
          // A question and its answer, as /assistants ends: the same piece, not a heading drawn at text size.
          <Questions flush className="mt-16 max-w-[48rem] sm:mt-20">
            <Question q="Which networks are next?">{soon}</Question>
          </Questions>
        ) : null}
      </article>
    </>
  );
}
