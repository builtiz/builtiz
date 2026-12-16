import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/network-mark';
import { ClosedLine } from '@/components/site/closed-line';
import { Question, Questions } from '@/components/site/questions';
import { Bullets, H2_REFERENCE as H2, LEAD, STANDALONE_LINK, STEP } from '@/components/site/site-pieces';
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

/** From 1024 px (64rem) the picture sits beside the steps, in the first screen; narrower, under all of them. */
const PICTURE_BESIDE = '(min-width: 64rem)';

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
            {/* `role="list"`: the site's CSS takes the list style away, and Safari then drops the list from screen readers. */}
            <ol role="list" className="flex flex-col">
              {page.steps.map((step, index) => (
                <li key={step} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-6 first:border-t-0 first:pt-0 sm:grid-cols-[3.5rem_minmax(0,1fr)]">
                  <span aria-hidden="true" className="text-display font-extrabold tabular-nums sm:text-heading">
                    {index + 1}
                  </span>
                  <p className={`max-w-[34rem] ${STEP}`}>
                    {/* The big number is hidden from screen readers, so they hear the step's number here. */}
                    <span className="sr-only">{`Step ${index + 1}. `}</span>
                    {step}
                  </p>
                </li>
              ))}
            </ol>
          </div>
          <figure className="m-0 w-full max-w-[22.5rem] justify-self-center lg:justify-self-end">
            {/* Beside the steps the picture is in the first screen, so the browser is told to fetch it early there, and only
                there (React lifts the `link` into the head). Under 1024 px it sits below every step, so it is fetched lazily,
                at low priority, and never competes with the fonts and the words. Its size is set, so nothing moves. */}
            <link rel="preload" as="image" href={picture.src} media={PICTURE_BESIDE} fetchPriority="high" />
            <Image src={picture} alt={page.picture.alt} width={size.width} height={size.height} unoptimized loading="lazy" className="h-auto w-full rounded-panel shadow-lift" />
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
            <Questions flush>
              {page.faq.map((item) => (
                <Question key={item.q} q={item.q}>
                  {item.a}
                </Question>
              ))}
            </Questions>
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
            <Link href={NETWORKS_HREF} className={STANDALONE_LINK}>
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
          <Bullets lines={lines} className="max-w-[40rem]" />
          {link ? (
            <p className="mt-4 text-lead">
              <Link href={link.href} className={STANDALONE_LINK}>
                {link.label}
              </Link>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function OtherNetwork({ page }: { page: ShownNetworkPage }) {
  return (
    <li>
      <Link
        href={page.href}
        className="inline-flex min-h-11 items-center gap-2.5 rounded-lg border border-input-edge/50 bg-card px-4 text-lead font-semibold transition-colors hover:border-input-edge hover:bg-accent active:bg-accent sm:min-h-12"
      >
        <NetworkIcon network={page.slug} className="size-4" />
        {page.name}
      </Link>
    </li>
  );
}
