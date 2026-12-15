import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { ClosedLine } from '@/components/site/closed-line';
import { reviewLine } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { checkedWords, NETWORKS_HREF, networkPage, networkPages, type ShownNetworkPage } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, networkPageStructuredData } from '@/lib/site-structured-data';
import { NETWORK_PICTURES } from './pictures';

/**
 * A network's page (builtiz.com/networks/{network}, docs/site-guide.md "Network"): "Connect {network} in {n} steps"
 * beside a capture of Builtiz's own screen for it, then what a post holds there, what Builtiz may do, what it does
 * not do, how to disconnect, questions, and the other networks. One page per network that is `live` or in `review`
 * (the review line first); any other address under /networks answers the site's not-found. Every word is in
 * lib/site-networks.ts.
 */
export const dynamicParams = false;

export function generateStaticParams(): { network: string }[] {
  return networkPages().map((page) => ({ network: page.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ network: string }> }): Promise<Metadata> {
  const page = networkPage((await params).network);
  return page ? pageMetadata(page.href) : {};
}

const siteHost = readSiteSettings(process.env).siteHost;

const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-heading';
// `break-words`: an address such as @name@mastodon.social breaks rather than push a phone sideways at a 20 px browser font.
const LEAD = 'text-title leading-7 text-ink-secondary break-words';

export default async function NetworkPage({ params }: { params: Promise<{ network: string }> }) {
  const page = networkPage((await params).network);
  if (!page) notFound();
  const picture = NETWORK_PICTURES[page.capture];
  if (!picture) throw new Error(`No picture for the capture "${page.capture}": import it in pictures.ts.`);
  const size = { width: Math.round(picture.width / 2), height: Math.round(picture.height / 2) };
  // Another network in review is left out, as on the home page and in the footer: a list of open networks never holds it.
  const others = networkPages().filter((other) => other.slug !== page.slug && !other.inReview);

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networkPageStructuredData(siteOrigin(siteHost), page)) }} /> : null}
      <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
        <header className="max-w-[44rem]">
          <p className="flex items-center gap-2 text-body font-semibold text-ink-secondary">
            <NetworkIcon network={page.slug} className="size-5" />
            {page.name}
          </p>
          <h1 className="mt-3 text-hero-phone font-extrabold sm:text-hero">{page.title}</h1>
          <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{page.line}</p>
          {/* A network in review says so first, so nobody reads the steps as open (decision 1A, 14 Dec 2026). */}
          {page.inReview ? (
            <p className="mt-5 max-w-[36rem] text-title leading-7 font-semibold text-foreground">{reviewLine(page.slug)}</p>
          ) : null}
          {/* Before launch, that the steps need an account no one can make yet (the 13 Dec site audit). */}
          <ClosedLine />
          <p className="mt-3 text-body text-muted-foreground">
            {`${page.name}'s own labels last checked `}
            <time dateTime={page.checkedOn}>{checkedWords(page.checkedOn)}</time>.
          </p>
        </header>

        <section aria-labelledby="steps" className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-10 sm:mt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)] lg:gap-20">
          <div>
            <h2 id="steps" className="sr-only">
              The steps
            </h2>
            <ol className="flex flex-col">
              {page.steps.map((step, index) => (
                <li key={step} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-6 first:border-t-0 first:pt-0 sm:grid-cols-[3.5rem_minmax(0,1fr)]">
                  <span aria-hidden="true" className="text-display font-extrabold tabular-nums sm:text-heading">
                    {index + 1}
                  </span>
                  <p className={`max-w-[34rem] ${LEAD} text-foreground`}>
                    {step}
                  </p>
                </li>
              ))}
            </ol>
          </div>
          <figure className="m-0 w-full max-w-[22.5rem] justify-self-center lg:justify-self-end">
            <Image src={picture} alt={page.picture.alt} width={size.width} height={size.height} unoptimized loading="eager" fetchPriority="high" className="h-auto w-full rounded-panel shadow-lift" />
            <figcaption className="mt-3 text-xs text-muted-foreground">
              {page.inReview ? `Builtiz's own screen, as a new account sees it once ${page.name} is open.` : `Builtiz's own screen, as a new account sees it.`}
              {page.captureNote ? ` ${page.captureNote}` : null}
            </figcaption>
          </figure>
        </section>

        <Block id="limits" title={`What a post holds on ${page.name}`} lines={page.limits} link={page.tool} />
        <Block id="access" title="What Builtiz can do" lines={page.access} link={page.accessLink} />
        <Block id="not-done" title={`What Builtiz does not do`} lines={page.notDone} />
        <Block id="disconnect" title="How to disconnect" lines={[page.disconnect.builtiz, page.disconnect.network]} />

        <section aria-labelledby="questions" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
            <h2 id="questions" className={H2}>
              Questions
            </h2>
            <dl className="flex flex-col divide-y divide-input-edge/30">
              {page.faq.map((item) => (
                <div key={item.q} className="py-5 first:pt-0">
                  <dt className="text-title font-semibold">{item.q}</dt>
                  <dd className={`mt-2 max-w-[38rem] ${LEAD}`}>{item.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <nav aria-labelledby="others" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <h2 id="others" className={H2}>
            {others.length > 0 ? 'Other networks' : 'Networks'}
          </h2>
          {others.length > 0 ? (
            <ul className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
              {others.map((other) => (
                <OtherNetwork key={other.slug} page={other} />
              ))}
            </ul>
          ) : null}
          <p className="mt-5 text-lead">
            <Link href={NETWORKS_HREF} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
              All networks
            </Link>
          </p>
        </nav>
      </article>
    </>
  );
}

/** One section of plain sentences under its heading, the heading at the left from 1024 px, and a link under them if given. */
function Block({ id, title, lines, link }: { id: string; title: string; lines: readonly string[]; link?: { href: string; label: string } | undefined }) {
  return (
    <section aria-labelledby={id} className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
        <h2 id={id} className={H2}>
          {title}
        </h2>
        <div>
          <List lines={lines} />
          {link ? (
            <p className="mt-4 text-lead">
              <Link href={link.href} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
                {link.label}
              </Link>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function List({ lines }: { lines: readonly string[] }): ReactNode {
  return (
    <ul className="flex max-w-[40rem] flex-col gap-3">
      {lines.map((line) => (
        <li key={line} className={`relative pl-5 ${LEAD} before:absolute before:top-[0.7rem] before:left-0 before:size-1.5 before:rounded-full before:bg-ink-secondary/60`}>
          {line}
        </li>
      ))}
    </ul>
  );
}

function OtherNetwork({ page }: { page: ShownNetworkPage }) {
  return (
    <li>
      <Link
        href={page.href}
        className="inline-flex min-h-11 items-center gap-2.5 rounded-lg border border-input-edge/50 bg-card px-4 text-lead font-semibold hover:border-input-edge sm:min-h-12"
      >
        <NetworkIcon network={page.slug} className="size-4" />
        {page.name}
      </Link>
    </li>
  );
}
