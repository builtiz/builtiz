import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/site/network-icon';
import { ClosedLine } from '@/components/site/closed-line';
import { FEATURES, reviewLabel } from '@/lib/site-claims';
import { pricingStatus } from '@/lib/site-pricing';
import { siteOrigin } from '@/lib/site-crawl';
import { demoNetworks } from '@/lib/site-demo';
import { readSiteSettings } from '@/lib/site-host';
import { networkPages, stepCount, type ShownNetworkPage } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, networksStructuredData } from '@/lib/site-structured-data';
import { GuideCard } from '@/components/site/guide-card';
import { GuideIntro } from '@/components/site/guide-intro';
import { TextLink } from '@/components/site/text-link';
import { PenLine, Send } from 'lucide-react';
import { shownAssistants } from '@/lib/site-assistants';
import { Question, Questions } from '@/components/site/questions';
import { LEAD, H2_REFERENCE } from '@/components/site/site-pieces';

export const metadata: Metadata = pageMetadata('/networks');

const siteHost = readSiteSettings(process.env).siteHost;

function Cards({ pages }: { pages: ShownNetworkPage[] }) {
  return (
    <ul className="mt-4 grid gap-3 min-[23rem]:grid-cols-2 lg:grid-cols-3">
      {pages.map((page) => (
        <li key={page.slug}>
          <GuideCard href={page.href} name={page.name} mark={<NetworkIcon network={page.slug} className="size-7 shrink-0" />}>
            {page.inReview ? <strong className="font-semibold">{reviewLabel(page.slug)} </strong> : null}
            {page.destination}
            {page.inReview ? null : <span className="whitespace-nowrap max-sm:block"><span className="max-sm:hidden"> · </span>{stepCount(page.steps.length)}</span>}
          </GuideCard>
        </li>
      ))}
    </ul>
  );
}

export default function NetworksPage() {
  const pages = networkPages();
  if (!pages.length) notFound();
  const supported = pages.filter((page) => !page.inReview);
  const free = supported.filter((page) => page.slug !== 'x');
  const paid = supported.filter((page) => page.slug === 'x');
  const paidAvailable = pricingStatus() === 'open';
  const previews = pages.filter((page) => page.inReview);
  const hasExample = ['bluesky', 'discord'].every((slug) => supported.some((page) => page.slug === slug)) && shownAssistants().length > 0;
  const hasThreadsPreview = demoNetworks().some((network) => network.network === 'threads' && network.soon);

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networksStructuredData(siteOrigin(siteHost), pages)) }} /> : null}
      <article className="pt-4 pb-16 sm:pt-6 lg:pb-24">
        <GuideIntro source={<PenLine className="size-7" />} destination={<Send className="size-6" />}>
          <h1 className="text-hero-phone text-balance sm:text-hero">Where Builtiz posts</h1>
          <p className={`mt-3 ${LEAD}`}>Schedule one update across your social accounts. <TextLink href="/tools/social-post-checker">Compare character limits</TextLink> and adapt your wording for each network.</p>
          <ClosedLine />
        </GuideIntro>

        {free.length ? (
          <section aria-labelledby="supported" className="mt-7 sm:mt-9">
            <h2 id="supported" className={H2_REFERENCE}>Included on Free</h2>
            <Cards pages={free} />
          </section>
        ) : null}
        {paid.length ? (
          <section aria-labelledby="paid" className="mt-8 border-t border-input-edge/40 pt-6">
            <h2 id="paid" className={H2_REFERENCE}>Paid plan required</h2>
            {!paidAvailable ? <p className="mt-2 text-lead text-ink-secondary">Paid plans aren’t available yet.</p> : null}
            <Cards pages={paid} />
          </section>
        ) : null}
        {hasThreadsPreview ? (
          <section aria-labelledby="public-preview" className="mt-8 border-t border-input-edge/40 pt-6">
            <h2 id="public-preview" className={H2_REFERENCE}>Preview only</h2>
            <p className="mt-2 text-lead text-ink-secondary">Check how your post fits on Threads. Posting there is unavailable.</p>
            <p className="mt-2 text-lead"><TextLink href="/#write-threads">Preview a Threads post</TextLink></p>
          </section>
        ) : null}
        {previews.length ? (
          <section aria-labelledby="previews" className="mt-9 border-t border-input-edge/40 pt-7">
            <h2 id="previews" className={H2_REFERENCE}>Builtiz test accounts only</h2>
            <p className="mt-2 text-lead text-ink-secondary">Explore the examples and see how setup would work.</p>
            <Cards pages={previews} />
          </section>
        ) : null}

        <section aria-labelledby="questions" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
          <h2 id="questions" className={H2_REFERENCE}>Questions</h2>
          <Questions flush>
            <Question q="How do I tailor a post for each network?">
              Write your update once. Then edit the version for each network in the same draft.
              {hasExample ? <> <TextLink href="/assistants#draft-example">See one update on Bluesky and Discord</TextLink>.</> : null}
            </Question>
            {FEATURES.plansShown && supported.some((page) => page.slug === 'x') ? (
              <Question q="Is X included on the free plan?">
                Posting to X requires a paid plan. {paidAvailable ? null : 'Paid plans aren’t available yet. '}<TextLink href="/pricing">Compare plans</TextLink>.
              </Question>
            ) : null}
          </Questions>
        </section>
      </article>
    </>
  );
}
