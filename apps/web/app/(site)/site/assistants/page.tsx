import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { ASSISTANTS_WORDS, assistantHref, shownAssistants } from '@/lib/site-assistants';
import { checkedWords } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-seo';

/**
 * The list of AI assistants (builtiz.com/assistants, docs/site-guide.md "AI assistants", picked 7 Dec 2026). Built
 * hidden: while no assistant is shown (lib/site-assistants.ts), it answers the site's not-found, and no link, footer
 * or sitemap names it. It goes live only once an assistant's steps are tested on the real assistant.
 */
export function generateMetadata(): Metadata {
  // No title or description for a page that answers not-found: the site's not-found brings its own.
  return shownAssistants().length > 0 ? pageMetadata('/assistants') : {};
}

const LEAD = 'text-title leading-7 text-ink-secondary';

export default function AssistantsPage() {
  // Read when the page is drawn: at build, then at most a day later (app/(site)/layout.tsx), so a lapsed test hides it.
  const shown = shownAssistants();
  if (shown.length === 0) notFound();

  return (
    <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
      <header className="max-w-[44rem]">
        <h1 className="text-hero-phone font-extrabold sm:text-hero">{ASSISTANTS_WORDS.title}</h1>
        <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{ASSISTANTS_WORDS.lead}</p>
      </header>

      <ul className="mt-10 flex max-w-[48rem] flex-col divide-y divide-input-edge/30 border-y border-input-edge/30 sm:mt-14">
        {shown.map((assistant) => (
          <li key={assistant.id}>
            <Link href={assistantHref(assistant)} className="group flex min-h-16 items-center gap-4 py-5">
              <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                <span className="text-step font-bold underline-offset-4 group-hover:underline">{assistant.name}</span>
                <span className="text-body text-ink-secondary">
                  {'Last tested '}
                  <time dateTime={assistant.lastTested!}>{checkedWords(assistant.lastTested!)}</time>
                </span>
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
  );
}
