import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GuideImage } from '@/components/site/guide-image';
import { longDate } from '@/components/site/legal-page';
import { ReferenceHeader } from '@/components/site/reference-header';
import { H2_REFERENCE, LEAD, STANDALONE_LINK, STEP } from '@/components/site/site-pieces';
import { HOME_WORDS, phaseFrom } from '@/lib/site-claims';
import { changelogEntries } from '@/lib/site-changelog';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { PUBLISHED_RELEASE } from '@/lib/site-pages';
import { docsStructuredData, jsonLd } from '@/lib/site-structured-data';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';
import calendarWeekTablet from '@/public/site/calendar-week-tablet.webp';

const FEED = '/changelog/rss.xml';
const page = pageMetadata('/changelog');
export const metadata: Metadata = PUBLISHED_RELEASE ? { ...page, alternates: { ...page.alternates, types: { 'application/rss+xml': FEED } } } : page;

const { siteHost } = readSiteSettings(process.env);

/** The entries that have a picture of the app. */
const PICTURES: Record<string, ReactNode> = {
  'run-your-own-copy': (
    <GuideImage
      image={calendarWeek}
      capture="calendar-week"
      label="Enlarge the Calendar screenshot"
      cuts={{ tablet: { image: calendarWeekTablet, capture: 'calendar-week-tablet' }, phone: { image: calendarWeekPhone, capture: 'calendar-week-phone' } }}
    />
  ),
};

/** What is new, newest first, each entry whole (Register 9 Dec, 9). Not found until a release is out. */
export default function ChangelogPage() {
  if (!PUBLISHED_RELEASE) notFound();
  return (
    <article className="pb-20 lg:pb-28">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(docsStructuredData(siteOrigin(siteHost), '/changelog', 'Changelog', PUBLISHED_RELEASE.on)) }} /> : null}
      <ReferenceHeader art="puffin" title="Changelog">
        <p className={LEAD}>
          What is new in Builtiz, newest first.
          {phaseFrom(process.env.SIGNUPS) === 'prelaunch' ? <> New accounts aren’t open yet, so you need <Link href="/docs/self-host" className="font-semibold text-foreground underline underline-offset-4 hover:decoration-2">your own copy</Link> to use the app.</> : null}
        </p>
        <a href={FEED} className={`mt-2 ${STANDALONE_LINK}`}>Follow by RSS</a>
      </ReferenceHeader>
      <div className="mx-auto w-[90%] max-w-4xl pt-4 sm:pt-6">
        {changelogEntries(PUBLISHED_RELEASE).map(({ id, on, title, text, link }) => (
          <section key={id} id={id} aria-labelledby={`${id}-title`} className="grid scroll-mt-24 gap-x-10 gap-y-2 border-t border-input-edge/25 py-8 first:border-t-0 target:border-foreground sm:grid-cols-[10rem_minmax(0,1fr)]">
            <p className="text-body leading-9 text-ink-secondary"><time dateTime={on}>{longDate(on)}</time></p>
            <div className="min-w-0">
              <h2 id={`${id}-title`} className={H2_REFERENCE}>{title}</h2>
              <p className={`mt-3 max-w-[38rem] ${STEP}`}>{text}</p>
              {/* A place on another page is a full page load: moving inside the app, the home page's editor ends up above the screen. */}
              {link ? <p className="mt-2">{link.href.includes('#') ? <a href={link.href} className={STANDALONE_LINK}>{link.label}</a> : <Link href={link.href} className={STANDALONE_LINK}>{link.label}</Link>}</p> : null}
              {PICTURES[id] ? (
                <figure className="mt-5">
                  <div className="rounded-panel ring-1 ring-input-edge/40">{PICTURES[id]}</div>
                  <figcaption className="mt-3 text-body text-ink-secondary">{HOME_WORDS.weekCaption}</figcaption>
                </figure>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </article>
  );
}
