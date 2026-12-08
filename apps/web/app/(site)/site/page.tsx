import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import type { Metadata } from 'next';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { StateBadge } from '@/components/post-state';
import { Demo } from '@/components/site/demo';
import { EARLY_ACCESS_ID, EarlyAccessForm } from '@/components/site/early-access-form';
import { emailListOpen, HOSTED_NETWORKS, liveNetworkNames, LOAD_TEST, networksAnswer, phaseFrom, PRODUCT_LINES, soonAnswer } from '@/lib/site-claims';
import { demoNetworks } from '@/lib/site-demo';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-seo';
import { NETWORKS_HREF, networkPages } from '@/lib/site-networks';
import { homeStructuredData, jsonLd } from '@/lib/site-structured-data';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';
import captureList from '@/lib/site-captures.json';
import { numbersFont } from '@/components/site/numbers-font';

/**
 * The home page of the public site (builtiz.com `/`), structure B, "Type and see" (chosen 26 Nov 2026): the visitor
 * types a post and sees it shaped for each network, then reads how Builtiz schedules and posts, and leaves an email
 * for launch. Every claim comes from lib/site-claims.ts; the demo runs on the composer's own rules (lib/site-demo.ts).
 */
export const metadata: Metadata = pageMetadata('/');

/** The site's own address, for the structured data; none on a copy with no site. */
const siteHost = readSiteSettings(process.env).siteHost;

/** A capture's alt text as lib/site-captures.json holds it, beside the files that draw it. */
function captureAlt(id: string): string {
  const capture = captureList.captures.find((one) => one.id === id);
  if (!capture) throw new Error(`lib/site-captures.json has no capture "${id}".`);
  return capture.alt;
}

const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-statement';
const LEAD = 'text-title leading-7 text-ink-secondary';

export default function SiteHome() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  // The form takes addresses only once the privacy page exists; until then the page offers none.
  const emailList = emailListOpen();
  const live = liveNetworkNames();
  const pages = networkPages();
  const soon = soonAnswer(
    demoNetworks()
      .filter((one) => one.soon)
      .map((one) => one.name),
  );
  // "Checks before it sends again" is true only while every network people can use can be asked whether a post is there.
  const checks = NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live').every((network) => RULES[network].check === 'exact');

  return (
    // `contents`: the wrapper only carries the numbers' font, and takes no part in the layout.
    <div className={`${numbersFont.variable} contents`}>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(homeStructuredData(siteOrigin(siteHost))) }} /> : null}
      <section aria-labelledby="hero" className="pt-8 pb-20 sm:pt-12 lg:pt-14 lg:pb-28">
        <Demo
          intro={
            <>
              <h1 id="hero" className="max-w-[12ch] text-landing-phone lg:text-landing">
                Write once, shaped for each network.
              </h1>
              <p className={`mt-5 max-w-[34rem] sm:mt-6 ${LEAD}`}>Type a post below. See how each network shows it: what fits, where it folds, and what is too long.</p>
            </>
          }
        />
      </section>

      <section id="how-it-works" aria-labelledby="how" className="border-t border-input-edge/30 py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
          <div>
            <h2 id="how" className={H2}>
              How it works
            </h2>
            <p className={`mt-4 max-w-[30rem] ${LEAD}`}>The demo above uses the same rules as Builtiz. {PRODUCT_LINES.audience}</p>
          </div>
          <ol className="flex flex-col">
            <Step number={1} title="Write it once.">
              {PRODUCT_LINES.counts}
            </Step>
            <Step number={2} title="Give a network its own words.">
              {PRODUCT_LINES.ownWords}
            </Step>
            <Step number={3} title="Choose a time.">
              {PRODUCT_LINES.time}
            </Step>
          </ol>
        </div>
      </section>

      {pages.length > 0 ? (
        <section aria-labelledby="where" className="pb-16 sm:pb-section">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
            <div>
              <h2 id="where" className={H2}>
                Where Builtiz posts
              </h2>
              <p className="mt-5 text-lead">
                <Link href={NETWORKS_HREF} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
                  All networks
                </Link>
              </p>
            </div>
            {/* One plain row per network, each to its own page (picked 7 Dec 2026): no line here, it is on the page. */}
            <ul className="flex flex-col divide-y divide-input-edge/30 border-y border-input-edge/30">
              {pages.map((page) => (
                <li key={page.slug}>
                  <Link href={page.href} className="group flex min-h-14 items-center gap-4 py-4">
                    <NetworkIcon network={page.slug} className="size-5 shrink-0" />
                    <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                      <span className="text-step font-bold underline-offset-4 group-hover:underline">{page.name}</span>
                      <span className="text-body text-ink-secondary">{page.title}</span>
                    </span>
                    <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="week" className="pb-16 sm:pb-section">
        <h2 id="week" className={H2}>
          See your whole week.
        </h2>
        <p className={`mt-4 max-w-[36rem] ${LEAD}`}>{PRODUCT_LINES.week}</p>
        <figure className="m-0 mt-10">
          <div className="overflow-hidden rounded-panel shadow-lift ring-1 ring-input-edge/40">
            {/* The whole week from 640px; on a phone, four days at a size that can be read. Only the one shown loads. Both are
                WebP made for this size (scripts/site-demo-seed.sql says how), so they are served as they are. */}
            <Image
              src={calendarWeek}
              alt={captureAlt('calendar-week')}
              sizes="(min-width: 1200px) 1152px, 100vw"
              unoptimized
              className="hidden h-auto w-full sm:block"
            />
            <Image
              src={calendarWeekPhone}
              alt={captureAlt('calendar-week-phone')}
              sizes="100vw"
              unoptimized
              className="block h-auto w-full sm:hidden"
            />
          </div>
          <figcaption className="mt-3 text-xs text-muted-foreground">The Calendar in Builtiz, with sample posts.</figcaption>
        </figure>
      </section>

      <section aria-labelledby="once" className="py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-24">
          <div>
            <h2 id="once" className={H2}>
              It posts once.
            </h2>
            <p className={`mt-4 max-w-[32rem] ${LEAD}`}>
              {PRODUCT_LINES.once}
              {checks ? ` ${PRODUCT_LINES.checks}` : null} {PRODUCT_LINES.failed}
            </p>
            <p className="mt-6 max-w-[32rem] border-l-2 border-input-edge/60 pl-4 text-body leading-6 text-ink-secondary" data-numbers="">
              {LOAD_TEST.line}
            </p>
          </div>
          <PostStates network={demoNetworks()[0]!.network} />
        </div>
      </section>

      <section aria-labelledby="promises" className="py-16 sm:py-section">
        <h2 id="promises" className="sr-only">
          What Builtiz will not do
        </h2>
        <ul className="flex max-w-[46rem] flex-col gap-3 text-promise font-bold sm:text-statement">
          {PRODUCT_LINES.promises.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="questions" className="py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <dl className="flex flex-col divide-y divide-input-edge/30 border-y border-input-edge/30">
            {prelaunch ? (
              <Question q="Can I use Builtiz now?">
                {emailList ? 'Not yet. Leave your email below, and Builtiz emails you when it opens.' : 'Not yet. New accounts open at launch.'}
              </Question>
            ) : null}
            {live.length > 0 ? (
              <Question q="Which networks does Builtiz post on?">
                {networksAnswer(live)}
                {soon ? ` ${soon}` : null}
              </Question>
            ) : null}
            <Question q="Will Builtiz post without asking?">{PRODUCT_LINES.asks}</Question>
            <Question q="Is the demo saved anywhere?">No. The demo runs in your browser. Nothing you type in it is sent to Builtiz.</Question>
          </dl>
        </div>
      </section>

      {prelaunch && emailList ? (
        <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="pt-8 pb-20 sm:pb-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-panel bg-card px-6 py-10 shadow-lift sm:px-12 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-start lg:gap-20">
            <div>
              <h2 id="launch" className={H2}>
                Get an email when Builtiz opens.
              </h2>
              <p className={`mt-4 max-w-[30rem] ${LEAD}`}>Builtiz is not open to new accounts yet.</p>
            </div>
            <EarlyAccessForm />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-7 first:border-t-0 first:pt-0 sm:grid-cols-[3.5rem_minmax(0,1fr)] sm:py-8">
      <span aria-hidden="true" className="text-display font-extrabold tabular-nums sm:text-statement">
        {number}
      </span>
      <div>
        <h3 className="text-step font-bold">{title}</h3>
        <p className={`mt-2 max-w-[34rem] ${LEAD}`}>{children}</p>
      </div>
    </li>
  );
}

function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div className="py-6">
      <dt className="text-title font-semibold">{q}</dt>
      <dd className={`mt-2 max-w-[38rem] ${LEAD}`}>{children}</dd>
    </div>
  );
}

/**
 * The states a post can be in, as the app shows them: its own state badges on sample posts. Drawn out of the tab
 * order, with one sentence for screen readers and a visible "Sample posts." under it.
 */
function PostStates({ network }: { network: Parameters<typeof NetworkIcon>[0]['network'] }) {
  const rows = [
    { when: 'Tomorrow, 9:05 AM', words: 'Paperkite 2.4 is out. You can now export any board as a PDF', state: 'scheduled' as const },
    { when: 'Today, 4:30 PM', words: 'Dark mode covers every screen in Paperkite, menus too', state: 'checking' as const },
    { when: 'Today, 9:00 AM', words: 'Big boards open twice as fast in the new version', state: 'posted' as const },
  ];
  const failedAt = 'Yesterday, 6:15 PM';
  const name = RULES[network].name;
  return (
    <figure className="m-0">
      <div aria-hidden="true" inert className="overflow-hidden rounded-panel bg-card text-body shadow-lift">
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.state} className="flex items-center gap-3 px-5 py-4">
              <NetworkIcon network={network} className="size-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{row.when}</p>
                <p className="truncate text-ink-secondary">{row.words}</p>
              </div>
              <StateBadge state={row.state} />
            </li>
          ))}
          <li className="flex items-start gap-3 bg-not-posted/40 px-5 py-4">
            <NetworkIcon network={network} className="mt-0.5 size-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{failedAt}</p>
              <p className="text-ink-secondary">{`${name} refused this post. Nothing was posted.`}</p>
              <span className="mt-2.5 inline-flex h-8 cursor-default items-center rounded-lg border border-input-edge/60 bg-card px-3 font-semibold">{`Try again on ${name}`}</span>
            </div>
            <StateBadge state="failed" />
          </li>
        </ul>
      </div>
      <figcaption className="mt-3 text-xs text-muted-foreground">
        <span aria-hidden="true">Sample posts.</span>
        <span className="sr-only">Sample posts in Builtiz. One is scheduled, one is being checked, one is posted, and one failed.</span>
      </figcaption>
    </figure>
  );
}
