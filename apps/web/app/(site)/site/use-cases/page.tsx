import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { RULES, type Network } from '@builtiz/connectors/rules';
import { NetworkIcon } from '@/components/site/network-icon';
import { H2_REFERENCE, LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { scenarios } from '@/lib/publishing-scenarios';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { exampleCollection, jsonLd } from '@/lib/site-structured-data';
import { pageMetadata } from '@/lib/site-map';
import { pricingStatus } from '@/lib/site-pricing';

const { siteHost } = readSiteSettings(process.env);
export const metadata: Metadata = pageMetadata('/use-cases');

function SamplePost({ network, text }: { network: Network; text: string }) {
  return (
    <div className="min-w-0 p-5 sm:p-6">
      <h3 className="flex items-center gap-2 text-title font-semibold">
        <NetworkIcon network={network} className="size-5 shrink-0" />
        <TextLink href={`/networks/${network}`}>{RULES[network].name}</TextLink>
      </h3>
      <blockquote dir="auto" className="mt-4 whitespace-pre-wrap break-words text-title leading-7 text-foreground">
        {text}
      </blockquote>
    </div>
  );
}

export default function UseCasesPage() {
  const paidAvailable = pricingStatus() === 'open';
  return (
    <article className="pt-4 pb-16 sm:pt-6 lg:pb-24">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(exampleCollection(siteOrigin(siteHost), scenarios)) }} /> : null}
      <header className="max-w-3xl">
        <h1 className="text-hero-phone text-balance sm:text-hero">Social media post examples</h1>
        <p className={`mt-3 max-w-[38rem] ${LEAD}`}>
          Pick an example to see the same update written for two audiences. Edit either version for free, without signing in.
        </p>
      </header>

      <nav id="examples" aria-label="Jump to an example" className="mt-6 grid scroll-mt-24 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        {scenarios.map(({ id, title, first, second }) => (
          <a key={id} href={`#${id}`} className="group flex min-h-14 items-center justify-between gap-2 border-t border-input-edge/30 py-3 text-body">
            <span>
              <span className="block text-lead font-semibold group-hover:underline">{title}</span>
              <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                {[first, second].map(({ network }) => (
                  <span className="inline-flex items-center gap-1" key={network}>
                    <NetworkIcon network={network} className="size-3.5" />
                    {RULES[network].name}
                  </span>
                ))}
              </span>
            </span>
            <ArrowDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
          </a>
        ))}
      </nav>

      {scenarios.map((scenario) => (
        <section
          key={scenario.id}
          id={scenario.id}
          aria-labelledby={`${scenario.id}-heading`}
          className="mt-7 scroll-mt-24 border-t border-input-edge/40 pt-6 sm:mt-12 sm:pt-10"
        >
          <h2 id={`${scenario.id}-heading`} className={H2_REFERENCE}>{scenario.title}</h2>
          <p className={`mt-3 max-w-[44rem] ${LEAD}`}>{scenario.summary}</p>
          <div className="mt-6 grid divide-y divide-input-edge/30 rounded-panel border border-input-edge/40 bg-card shadow-card md:grid-cols-2 md:divide-x md:divide-y-0">
            <SamplePost {...scenario.first} />
            <SamplePost {...scenario.second} />
          </div>
          {scenario.imageDescription ? (
            <aside aria-label="Example image description" className="mt-4 rounded-xl border border-input-edge/40 bg-card p-4">
              <h3 className="text-lead font-semibold">Example image description</h3>
              <p className="mt-1 text-lead text-ink-secondary">{scenario.imageDescription}</p>
            </aside>
          ) : null}
          <div className="mt-5 grid gap-4 md:grid-cols-2 md:gap-8">
            <div>
              <h3 className="text-title font-semibold">What to include</h3>
              <p className="mt-1 text-lead leading-relaxed text-ink-secondary">{scenario.audienceTip}</p>
            </div>
            <div>
              <h3 className="text-title font-semibold">Before you share</h3>
              <p className="mt-1 text-lead leading-relaxed text-ink-secondary">{scenario.privacyTip}</p>
            </div>
          </div>
          {scenario.requiresPaidPlan ? (
            <p className="mt-4 text-lead text-ink-secondary">
              Checking an X post is free. Posting to X with Builtiz requires a <TextLink href="/pricing">paid plan</TextLink>.
              {paidAvailable ? null : ' Paid plans aren’t available yet.'}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1">
            <Link href={`/tools/social-post-checker#${scenario.id}`} className={`gap-2 ${STANDALONE_LINK}`}>
              Edit these posts <span className="sr-only">for {scenario.title.toLowerCase()}</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </Link>
            {scenario.relatedTool ? (
              <Link href={scenario.relatedTool.href} className={STANDALONE_LINK}>{scenario.relatedTool.label}</Link>
            ) : null}
            <a href="#examples" className="inline-flex min-h-11 items-center gap-1.5 text-body font-medium text-ink-secondary hover:underline sm:ml-auto">
              <ArrowUp aria-hidden="true" className="size-4" /> All examples
            </a>
          </div>
        </section>
      ))}
      <section aria-labelledby="next" className="mt-16 border-t border-input-edge/40 pt-8">
        <h2 id="next" className={H2_REFERENCE}>From your example to your own post</h2>
        <p className={`mt-3 max-w-[44rem] ${LEAD}`}>
          Replace the example with your news and adjust each version in the free{' '}
          <TextLink href="/tools/social-post-checker">social post checker</TextLink>.
          See where you can schedule posts with Builtiz and what each account needs in the{' '}
          <TextLink href="/networks">network guides</TextLink>.
        </p>
      </section>
    </article>
  );
}
