import type { ReactNode } from 'react';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';
import { H2_REFERENCE, LEAD } from './site-pieces';

const { siteHost } = readSiteSettings(process.env);

export function CheckerPage({ href, title, lead, children, questions }: {
  href: '/tools/social-image-checker' | '/tools/social-link-checker';
  title: string;
  lead: string;
  children: ReactNode;
  questions: readonly { question: string; answer: ReactNode }[];
}) {
  return (
    <article className="min-w-0 pt-6 pb-20 sm:pt-12 lg:pb-28">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), href)) }} /> : null}
      <header className="max-w-3xl">
        <h1 className="text-hero-phone text-balance sm:text-hero">{title}</h1>
        <p className={`mt-4 max-w-[43rem] ${LEAD}`}>{lead}</p>
      </header>
      {children}
      <div className="mt-14 divide-y divide-input-edge/30 border-t border-input-edge/30 sm:mt-20">
        {questions.map(({ question, answer }) => (
          <section key={question} className="grid gap-3 py-7 sm:py-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-20">
            <h2 className={H2_REFERENCE}>{question}</h2>
            <div className={`max-w-[38rem] space-y-3 ${LEAD}`}>{answer}</div>
          </section>
        ))}
      </div>
    </article>
  );
}
