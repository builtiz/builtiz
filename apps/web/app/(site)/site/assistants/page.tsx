import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { ClosedLine } from '@/components/site/closed-line';
import { assistantConnectTitle } from '@/lib/site-assistant-pages';
import { ASSISTANTS_WORDS, assistantHref, shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { assistantsStructuredData, jsonLd } from '@/lib/site-structured-data';
import { SiteRow, SiteRows } from '@/components/site/site-row';
import { Question, Questions } from '@/components/site/questions';
import { LEAD } from '@/components/site/site-pieces';

/**
 * The list of AI assistants (builtiz.com/assistants, docs/site-guide.md "AI assistants", picked 7 Dec 2026): one row
 * per assistant tested within 90 days (lib/site-assistants.ts), each to its own page, saying what the click costs,
 * "Connect Claude in 3 steps", as the home page's rows do (Register 13 Dec, 3); the day it was tested is on its page.
 * While none is shown, it answers the site's not-found, and no link, footer or sitemap names it.
 */
export function generateMetadata(): Metadata {
  // No title or description for a page that answers not-found (none drawn today): the site's not-found brings its own.
  return pageMetadata('/assistants');
}

const siteHost = readSiteSettings(process.env).siteHost;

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
          <ClosedLine />
        </header>

        <SiteRows className="mt-10 max-w-[48rem] sm:mt-14">
          {shown.map((assistant) => (
            // Its maker's logo, as /networks shows each network's mark (Register 10 Dec, 7).
            <SiteRow key={assistant.id} href={assistantHref(assistant)} mark={<AssistantLogo id={assistant.id} />} name={assistant.name} detail={assistantConnectTitle(assistant)} />
          ))}
        </SiteRows>

        <Questions flush className="mt-16 max-w-[48rem] sm:mt-20">
          <Question q={ASSISTANTS_WORDS.asks.q}>{ASSISTANTS_WORDS.asks.a}</Question>
        </Questions>
      </article>
    </>
  );
}
