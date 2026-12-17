import type { Metadata } from 'next';
import { ArrowLeft, PenLine, ChevronDown } from 'lucide-react';
import { GuideIntro } from '@/components/site/guide-intro';
import { GuideImage } from '@/components/site/guide-image';
import { HelpRow } from '@/components/site/guide-help';
import { TextLink } from '@/components/site/text-link';
import styles from '@/components/site/draft-example.module.css';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/site/network-icon';
import { ClosedLine } from '@/components/site/closed-line';
import { Bullets, H2_REFERENCE as H2, LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';
import { FEATURES, phaseFrom, reviewLabel } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { NETWORKS_HREF, networkPage, networkPages, type ShownNetworkPage } from '@/lib/site-networks';
import { pricingNotice, pricingStatus } from '@/lib/site-pricing';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, networkPageStructuredData } from '@/lib/site-structured-data';
import { NETWORK_PICTURES } from './pictures';

export const dynamicParams = false;

export function generateStaticParams(): { network: string }[] {
  return networkPages().map((page) => ({ network: page.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ network: string }> }): Promise<Metadata> {
  const page = networkPage((await params).network);
  return page ? pageMetadata(page.href) : {};
}

const { siteHost, appUrl } = readSiteSettings(process.env);

/** From 1024 px (64rem) the picture sits beside the steps, in the first screen; narrower, under all of them. */
const PICTURE_BESIDE = '(min-width: 64rem)';

export default async function NetworkPage({ params }: { params: Promise<{ network: string }> }) {
  const page = networkPage((await params).network);
  if (!page) notFound();
  const picture = NETWORK_PICTURES[page.capture];
  if (!picture) throw new Error(`No picture for the capture "${page.capture}": import it in pictures.ts.`);
  // Another network in review is left out, as on the home page and in the footer: a list of open networks never holds it.
  const others = networkPages().filter((other) => other.slug !== page.slug && !other.inReview);

  const accounts = !page.inReview && appUrl && phaseFrom(process.env.SIGNUPS) !== 'prelaunch' ? `${appUrl}/social-accounts` : null;
  // The public checkout flag tells us whether someone can buy a plan, not who already has X access.
  const xNotice = accounts && page.slug === 'x' && pricingStatus() === 'before' ? pricingNotice({ prelaunch: false, emailList: false }).strong : null;
  const setup = (
    <div className="grid items-stretch lg:grid-cols-[1.5fr_1fr]">
      <ol role="list" className="min-w-0 divide-y divide-input-edge/30 p-5 sm:p-8">
        {page.steps.map((step, index) => (
          <li key={step.title} className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 py-6 first:pt-0 last:pb-0">
            <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-foreground text-title font-bold text-card">{index + 1}</span>
            <h2 className="text-step leading-7"><span className="sr-only">{`Step ${index + 1}. `}</span>{step.title}</h2>
            <p className="col-span-2 mt-2 text-lead leading-6 sm:col-span-1 sm:col-start-2">{step.body}</p>
          </li>
        ))}
      </ol>
      <figure className={`${styles.paper} flex flex-col items-center justify-center gap-4 p-5 sm:p-8`}>
        {!page.inReview ? <link rel="preload" as="image" href={picture.src} media={PICTURE_BESIDE} fetchPriority="high" /> : null}
        <GuideImage image={picture} capture={page.capture} label={`Enlarge the ${page.name} setup screenshot`} />
        {page.captureNote ? <figcaption className="text-center text-body leading-5 text-ink-secondary">{page.captureNote}</figcaption> : null}
      </figure>
    </div>
  );

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networkPageStructuredData(siteOrigin(siteHost), page)) }} /> : null}
      <article className="mx-auto max-w-[66rem] pt-4 pb-16 [overflow-wrap:anywhere] sm:pt-6 sm:pb-24">
        <Link href={NETWORKS_HREF} className={`${STANDALONE_LINK} mb-2 gap-1 text-lead text-ink-secondary`}>
          <ArrowLeft aria-hidden="true" className="size-4" />All networks
        </Link>
        <GuideIntro source={<PenLine className="size-7" />} destination={<NetworkIcon network={page.slug} className="size-7" />}>
          <h1 className="text-hero-phone text-balance sm:text-hero">{page.title}</h1>
          {page.inReview ? <p className="mt-3 text-title leading-7 font-semibold">{reviewLabel(page.slug)} Only Builtiz test accounts can connect.</p> : null}
          <p className={`mt-2 ${LEAD}`}>{page.line}</p>
          {page.inReview ? null : <ClosedLine />}
          {accounts ? (
            <p className="mt-3 text-lead">
              {xNotice ? (
                <>{xNotice} If you already have access to X in Builtiz, <TextLink href={accounts}>open Social accounts</TextLink>.</>
              ) : <TextLink href={accounts}>Open Social accounts in Builtiz</TextLink>}
            </p>
          ) : null}
        </GuideIntro>

        <section id="steps" aria-label="Setup" className="mt-6 scroll-mt-24 overflow-hidden rounded-3xl border border-input-edge/25 bg-card shadow-card sm:mt-8">
          {page.inReview ? (
            <details className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 p-5 text-title font-semibold hover:underline focus-visible:-outline-offset-4 sm:px-8 [&::-webkit-details-marker]:hidden">
                Preview setup for {page.name}<ChevronDown aria-hidden="true" className="size-5 group-open:rotate-180" />
              </summary>
              {setup}
            </details>
          ) : setup}
          <section aria-labelledby="limits" className="grid items-center gap-2 bg-foreground p-5 text-card selection:bg-card selection:text-foreground sm:px-8 sm:py-7 lg:grid-cols-[1fr_2fr]">
            <h2 id="limits" className={H2}>Post limits</h2>
            <div>
              <p className="text-title font-semibold">{page.counts}</p>
              {page.tool ? <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline-card" href={page.tool.href}>{page.tool.label}</Link> : null}
            </div>
          </section>
        </section>

        <section aria-labelledby="questions" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
          <div>
            <h2 id="questions" className={H2}>Questions</h2>
            {page.slug === 'x' && FEATURES.plansShown ? <p className="mt-3 text-lead"><TextLink href="/pricing">Compare X posting limits by plan</TextLink></p> : null}
            <p className="mt-3 text-lead"><TextLink href="/tools/social-media-bio-generator">Prepare your profile for free</TextLink></p>
            {page.accessLink ? <p className="mt-3 text-lead"><TextLink href={page.accessLink.href}>{page.accessLink.label}</TextLink></p> : null}
          </div>
          <div className="min-w-0 divide-y divide-input-edge/30 border-b border-input-edge/30 lg:-mt-3">
            <HelpRow title={`What can I post on ${page.name}?`}><Bullets lines={page.limits} /></HelpRow>
            <div id="not-done" className="scroll-mt-24">
              <HelpRow title="What isn’t supported?"><Bullets lines={page.notDone} /></HelpRow>
            </div>
            <div id="access" className="scroll-mt-24">
              <HelpRow title="What can Builtiz access?"><Bullets lines={page.access} /></HelpRow>
            </div>
            {page.faq.map(({ q, a }) => (
              <HelpRow key={q} title={q}>{a}</HelpRow>
            ))}
            <div id="disconnect" className="scroll-mt-24">
              <HelpRow title={`How do I disconnect ${page.name}?`}><Bullets lines={[page.disconnect.builtiz, page.disconnect.network]} /></HelpRow>
            </div>
          </div>
        </section>

        <nav aria-labelledby="others" className="mt-10 border-t border-input-edge/50 pt-7">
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
