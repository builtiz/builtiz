import { GuideDraftExampleLink, GuideSwitch } from '@/components/site/home-example';
import type { Metadata } from 'next';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { countText } from '@builtiz/connectors/rules';
import { GuideImage } from '@/components/site/guide-image';
import { HelpRow } from '@/components/site/guide-help';
import { TEXT_LINK, TextLink } from '@/components/site/text-link';
import styles from '@/components/site/draft-example.module.css';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/site/network-icon';
import { serverAddress } from '@/lib/assistants';
import { assistantHref, shownAssistants } from '@/lib/site-assistants';
import { firstDraftNetworks } from '../../assistants/first-draft-preview';
import { ClosedLine } from '@/components/site/closed-line';
import { Bullets, H2_REFERENCE as H2, LEAD } from '@/components/site/site-pieces';
import { phaseFrom, reviewLabel } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { networkPage, networkPages } from '@/lib/site-networks';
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

export default async function NetworkPage({ params }: { params: Promise<{ network: string }> }) {
  const page = networkPage((await params).network);
  if (!page) notFound();
  const picture = NETWORK_PICTURES[page.capture];
  if (!picture) throw new Error(`No picture for the capture "${page.capture}": import it in pictures.ts.`);
  const accounts = !page.inReview && appUrl && phaseFrom(process.env.SIGNUPS) !== 'prelaunch' ? `${appUrl}/social-accounts` : null;
  // The public checkout flag tells us whether someone can buy a plan, not who already has X access.
  const xNotice = page.slug === 'x' && pricingStatus() === 'before'
    ? pricingNotice({ prelaunch: false, emailList: false }).strong
    : null;
  const relatedSlug = page.slug === 'x' ? 'linkedin' : page.slug === 'linkedin' ? 'x' : null;
  const relatedGuide = relatedSlug ? networkPage(relatedSlug) : null;
  const draftNetworks = firstDraftNetworks();
  const [firstGuide, ...otherGuides] = (page.slug === draftNetworks?.bluesky.slug || page.slug === draftNetworks?.discord.slug)
    && serverAddress(appUrl ?? '').startsWith('http')
    ? shownAssistants().map(({ id, name }) => ({ id, name, href: assistantHref({ id }) }))
    : [];
  const exampleCount = page.slug === 'bluesky' ? countText('bluesky', page.example.text) : null;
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
        <GuideImage image={picture} capture={page.capture} label={`Enlarge the ${page.name} setup screenshot`} explicitLink />
        {page.captureNote ? <figcaption className="text-center text-body leading-5 text-ink-secondary">{page.captureNote}</figcaption> : null}
      </figure>
    </div>
  );

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networkPageStructuredData(siteOrigin(siteHost), page)) }} /> : null}
      <article className="mx-auto max-w-[66rem] pt-4 pb-16 [overflow-wrap:anywhere] sm:pt-6 sm:pb-24">
        <GuideSwitch group="networks" id={page.slug} linksInExample={firstGuide ? [firstGuide.href, ...otherGuides.map(({ href }) => href)] : []} />
        <header className="grid items-start gap-5 rounded-3xl bg-muted p-5 sm:gap-7 sm:p-8 lg:grid-cols-2">
          <div>
            {page.inReview ? <p className="mb-2 text-lead font-semibold text-ink-secondary">{reviewLabel(page.slug)} Only Builtiz test accounts can connect.</p> : null}
            <h1 className="text-hero-phone text-balance sm:text-hero">{page.title}</h1>
            <p className={`mt-2 ${LEAD}`}>{page.line}</p>
            {xNotice ? <p className="mt-2 text-lead font-semibold">{xNotice}</p> : null}
            {page.inReview ? null : <ClosedLine />}
            {page.beforeSetup ? (
              <ul className="mt-4 space-y-2 border-t border-input-edge/40 pt-3 text-body leading-6 text-ink-secondary">
                {page.beforeSetup.map((line) => <li key={line}>{line}</li>)}
              </ul>
            ) : null}
            {page.slug === 'x' ? (
              <Link className={`inline-flex min-h-11 items-center text-body ${TEXT_LINK}`} href="/pricing">
                Compare X posting limits by plan
              </Link>
            ) : null}
          </div>
          <figure id="example" className="min-w-0 scroll-mt-24 rounded-2xl border border-input-edge/30 bg-card p-4 shadow-card sm:p-5">
            <p className="flex items-center gap-2 text-lead font-semibold">
              <NetworkIcon network={page.slug} className="size-5 shrink-0" />
              {page.name} example
            </p>
            <p className="mt-1 text-body text-ink-secondary">
              {page.example.format}{exampleCount === null ? null : <> · {exampleCount} characters</>}
            </p>
            {page.example.title ? <p className="mt-3 text-title font-semibold">{page.example.title}</p> : null}
            <blockquote className="mt-3 text-lead leading-6">{page.example.text}</blockquote>
            {page.example.details ? <p className="mt-2 text-body font-semibold text-ink-secondary">{page.example.details}</p> : null}
            {relatedGuide && !relatedGuide.inReview ? (
              <figcaption className="mt-2 border-t border-input-edge/30 pt-1 text-body">
                <Link className={`inline-flex min-h-11 items-center gap-2 ${TEXT_LINK}`} href={relatedGuide.href}>
                  Compare with {relatedGuide.name}
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </Link>
              </figcaption>
            ) : null}
            {firstGuide ? (
              <figcaption className="mt-2 text-body">
                <GuideDraftExampleLink network={page.slug} guides={[firstGuide, ...otherGuides]} />
              </figcaption>
            ) : null}
          </figure>
        </header>

        {accounts ? (
          <p className="mt-3 text-lead">
            {xNotice ? <>If you already have access to X in Builtiz, <TextLink href={accounts}>open Social accounts</TextLink>.</>
              : <TextLink href={accounts}>Open Social accounts in Builtiz</TextLink>}
          </p>
        ) : null}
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

      </article>
    </>
  );
}
