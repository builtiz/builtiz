import type { Metadata } from 'next';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/network-mark';
import { liveNetworkNames, networksAnswer, soonAnswer } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { demoNetworks } from '@/lib/site-demo';
import { readSiteSettings } from '@/lib/site-host';
import { networkPages } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-seo';
import { jsonLd, networksStructuredData } from '@/lib/site-structured-data';

/**
 * The list of networks (builtiz.com/networks, docs/site-guide.md "Networks", picked 7 Dec 2026): one row per live
 * network in the site's order, each to its own page, then which networks are next. Drawn only while there is a
 * network page to list, so no row ever links to a page that does not exist.
 */
export const metadata: Metadata = pageMetadata('/networks');

const siteHost = readSiteSettings(process.env).siteHost;

const LEAD = 'text-title leading-7 text-ink-secondary';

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
        </header>

        <ul className="mt-10 flex max-w-[48rem] flex-col divide-y divide-input-edge/30 border-y border-input-edge/30 sm:mt-14">
          {pages.map((page) => (
            <li key={page.slug}>
              <Link href={page.href} className="group flex min-h-16 items-center gap-4 py-5 sm:gap-5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-card shadow-card">
                  <NetworkIcon network={page.slug} className="size-5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-6">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-step font-bold underline-offset-4 group-hover:underline">{page.name}</span>
                    <span className="text-body text-ink-secondary">{page.counts}</span>
                  </span>
                  <span className="mt-1 text-body font-semibold text-ink-secondary sm:mt-0 sm:shrink-0">{page.title}</span>
                </span>
                <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
              </Link>
            </li>
          ))}
        </ul>

        {soon ? (
          <section aria-labelledby="next" className="mt-16 max-w-[48rem] sm:mt-20">
            <h2 id="next" className="text-title font-semibold">
              Which networks are next?
            </h2>
            <p className={`mt-2 ${LEAD}`}>{soon}</p>
          </section>
        ) : null}
      </article>
    </>
  );
}
