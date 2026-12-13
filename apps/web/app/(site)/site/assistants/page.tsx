import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { assistantConnectTitle } from '@/lib/site-assistant-pages';
import { ASSISTANTS_WORDS, assistantHref, shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-seo';
import { assistantsStructuredData, jsonLd } from '@/lib/site-structured-data';

/**
 * The list of AI assistants (builtiz.com/assistants, docs/site-guide.md "AI assistants", picked 7 Dec 2026): one row
 * per assistant tested within 90 days (lib/site-assistants.ts), each to its own page, saying what the click costs,
 * "Connect Claude in 3 steps", as the home page's rows do (Register 13 Dec, 3); the day it was tested is on its page.
 * While none is shown, it answers the site's not-found, and no link, footer or sitemap names it.
 */
export function generateMetadata(): Metadata {
  // No title or description for a page that answers not-found: the site's not-found brings its own.
  return shownAssistants().length > 0 ? pageMetadata('/assistants') : {};
}

const siteHost = readSiteSettings(process.env).siteHost;

const LEAD = 'text-title leading-7 text-ink-secondary';

export default function AssistantsPage() {
  // Read when the page is drawn: at build, then on the first visit more than a day later (ISR, app/(site)/layout.tsx).
  const shown = shownAssistants();
  if (shown.length === 0) notFound();

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantsStructuredData(siteOrigin(siteHost))) }} /> : null}
      <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
        <header className="max-w-[44rem]">
          <h1 className="text-hero-phone font-extrabold sm:text-hero">{ASSISTANTS_WORDS.title}</h1>
          <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{ASSISTANTS_WORDS.lead}</p>
        </header>

        <ul className="mt-10 flex max-w-[48rem] flex-col divide-y divide-input-edge/30 border-y border-input-edge/30 sm:mt-14">
          {shown.map((assistant) => (
            <li key={assistant.id}>
              <Link href={assistantHref(assistant)} className="group flex min-h-16 items-center gap-4 py-5 sm:gap-5">
                {/* Its maker's logo, as /networks shows each network's mark (Register 10 Dec, 7). */}
                <AssistantLogo id={assistant.id} />
                <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                  <span className="text-step font-bold underline-offset-4 group-hover:underline">{assistant.name}</span>
                  <span className="text-body text-ink-secondary">{assistantConnectTitle(assistant)}</span>
                </span>
                <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
              </Link>
            </li>
          ))}
        </ul>

        <dl className="mt-16 max-w-[48rem] sm:mt-20">
          <dt className="text-title font-semibold">{ASSISTANTS_WORDS.asks.q}</dt>
          <dd className={`mt-2 ${LEAD}`}>{ASSISTANTS_WORDS.asks.a}</dd>
        </dl>
      </article>
    </>
  );
}
