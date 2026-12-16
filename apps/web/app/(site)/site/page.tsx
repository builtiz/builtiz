import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { NetworkIcon } from '@/components/network-mark';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { StateBadge } from '@/components/post-state';
import { Demo } from '@/components/site/demo';
import { Question, Questions } from '@/components/site/questions';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { serverAddress } from '@/lib/assistants';
import { assistantRows } from '@/lib/site-assistant-pages';
import { ASSISTANTS_HREF, ASSISTANTS_WORDS } from '@/lib/site-assistants';
import { emailListOpen, HOME_WORDS, HOSTED_NETWORKS, liveNetworkNames, LOAD_TEST, networksAnswer, phaseFrom, PRODUCT_LINES, reviewLine, reviewNetworks, soonAnswer } from '@/lib/site-claims';
import { demoNetworks } from '@/lib/site-demo';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { NETWORKS_HREF, networkPages } from '@/lib/site-networks';
import { PRICING_HREF, pricingAnswer } from '@/lib/site-pricing';
import { homeStructuredData, jsonLd } from '@/lib/site-structured-data';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';
import captureList from '@/lib/site-captures.json';
import { numbersFont } from '@/components/site/numbers-font';
import { TextLink } from '@/components/site/text-link';
import { SiteRow, SiteRows } from '@/components/site/site-row';
import { H2, LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';

/**
 * The home page of the public site (builtiz.com `/`), structure B, "Type and see" (chosen 26 Nov 2026): the visitor
 * types a post and sees it shaped for each network, then sees where Builtiz posts, the AI assistants it works in, the
 * week and how it posts, and leaves an email for launch. The numbered "How it works" steps were cut on 9 Dec 2026: the demo shows writing once
 * and a network's own words, and the week shows choosing a time. Every claim comes from lib/site-claims.ts; the demo
 * runs on the composer's own rules (lib/site-demo.ts), and every sentence the page says is in `HOME_WORDS` there.
 */
export const metadata: Metadata = pageMetadata('/');

/** The site's own address, for the structured data; none on a copy with no site. */
const settings = readSiteSettings(process.env);
const siteHost = settings.siteHost;
/** Builtiz's address for assistants, read at build: an assistant's page, and so its row here, is drawn only with one. */
const address = serverAddress(settings.appUrl ?? '');

/** A capture's alt text as lib/site-captures.json holds it, beside the files that draw it. */
function captureAlt(id: string): string {
  const capture = captureList.captures.find((one) => one.id === id);
  if (!capture) throw new Error(`lib/site-captures.json has no capture "${id}".`);
  return capture.alt;
}

/**
 * One gap between sections (apps/web/DESIGN.md, Layout): each section carries it below itself, so no two meet and
 * double it (the 15 Dec audits measured 96 px between the first sections and 192 px between the later ones).
 */
const SECTION = 'pb-16 sm:pb-section';
/** The first section after the demo: a rule above it marks where the demo ends, with the same gap under the rule. */
const AFTER_DEMO = `border-t border-input-edge/30 pt-16 sm:pt-section ${SECTION}`;

export default function SiteHome() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  // The form takes addresses only once the privacy page exists; until then the page offers none.
  const emailList = emailListOpen();
  const live = liveNetworkNames();
  // The rows name the open networks only; one in review is named in the answer below, with its review line.
  const pages = networkPages().filter((page) => !page.inReview);
  const review = reviewNetworks().map(reviewLine).join(' ');
  const assistants = assistantRows(address);
  const map = siteMap();
  const tools = map.filter((page) => page.group === 'tools');
  // "All networks" and "All assistants", as the footer says them.
  const allOf = (group: 'networks' | 'assistants') => map.find((page) => page.group === group && page.all)?.all;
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
                {HOME_WORDS.headline}
              </h1>
              <p className={`mt-5 max-w-[34rem] sm:mt-6 ${LEAD}`}>{HOME_WORDS.subline}</p>
            </>
          }
        />
      </section>

      {pages.length > 0 ? (
        <section aria-labelledby="where" className={AFTER_DEMO}>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
            <div>
              <h2 id="where" className={H2}>
                Where Builtiz posts
              </h2>
              <p className="mt-5 text-lead">
                <Link href={NETWORKS_HREF} className={STANDALONE_LINK}>
                  {allOf('networks')}
                </Link>
              </p>
              {/* The free tools, beside the networks they are for (decided 9 Dec 2026), until the bar links them at 3. */}
              {tools.map((tool) => (
                <p key={tool.href} className="mt-1 text-lead text-ink-secondary">
                  {`${HOME_WORDS.freeTool} `}
                  <Link href={tool.href} className={`${STANDALONE_LINK} text-foreground`}>
                    {tool.label}
                  </Link>
                </p>
              ))}
            </div>
            {/* One plain row per network, each to its own page (picked 7 Dec 2026): no line here, it is on the page. */}
            <SiteRows>
              {pages.map((page) => (
                <SiteRow key={page.slug} size="home" href={page.href} mark={<NetworkIcon network={page.slug} className="size-5 shrink-0" />} name={page.name} detail={page.title} />
              ))}
            </SiteRows>
          </div>
        </section>
      ) : null}

      {/* The assistants it works in, in the rows the networks have (Register 13 Dec, 3): each to its own page. */}
      {assistants.length > 0 ? (
        <section aria-labelledby="assistants" className={pages.length > 0 ? SECTION : AFTER_DEMO}>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
            <div>
              <h2 id="assistants" className={H2}>
                {ASSISTANTS_WORDS.title}
              </h2>
              <p className="mt-5 text-lead">
                <Link href={ASSISTANTS_HREF} className={STANDALONE_LINK}>
                  {allOf('assistants')}
                </Link>
              </p>
            </div>
            <SiteRows>
              {assistants.map((assistant) => (
                <SiteRow key={assistant.id} size="home" href={assistant.href} mark={<AssistantLogo id={assistant.id} size="home" />} name={assistant.name} detail={assistant.title} />
              ))}
            </SiteRows>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="week" className={pages.length > 0 || assistants.length > 0 ? SECTION : AFTER_DEMO}>
        <h2 id="week" className={H2}>
          {HOME_WORDS.weekTitle}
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
          <figcaption className="mt-3 text-xs text-muted-foreground">{HOME_WORDS.weekCaption}</figcaption>
        </figure>
      </section>

      <section aria-labelledby="once" className={SECTION}>
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-24">
          <div>
            <h2 id="once" className={H2}>
              {HOME_WORDS.onceTitle}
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

      <section aria-labelledby="promises" className={SECTION}>
        <h2 id="promises" className="sr-only">
          {HOME_WORDS.promisesTitle}
        </h2>
        <ul className="flex max-w-[46rem] flex-col gap-3 text-promise font-bold sm:text-statement">
          {PRODUCT_LINES.promises.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="questions" className={SECTION}>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
          <h2 id="questions" className={H2}>
            {HOME_WORDS.questionsTitle}
          </h2>
          <Questions>
            {prelaunch ? (
              <Question q={HOME_WORDS.now.q}>{emailList ? HOME_WORDS.now.withList : HOME_WORDS.now.withoutList}</Question>
            ) : null}
            {live.length > 0 ? (
              <Question q={HOME_WORDS.networksQ}>
                {networksAnswer(live)}
                {soon ? ` ${soon}` : null}
                {review ? ` ${review}` : null}
              </Question>
            ) : null}
            <Question q={HOME_WORDS.asksQ}>{PRODUCT_LINES.asks}</Question>
            <Question q={HOME_WORDS.demo.q}>{HOME_WORDS.demo.a}</Question>
            <Question q={HOME_WORDS.cost.q}>
              {pricingAnswer()}{' '}
              <TextLink href={PRICING_HREF}>{HOME_WORDS.cost.link}</TextLink>
              .
            </Question>
          </Questions>
        </div>
      </section>

      {prelaunch && emailList ? (
        <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="pb-20 sm:pb-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-panel bg-card px-6 py-10 shadow-lift sm:px-12 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-start lg:gap-20">
            <div>
              <h2 id="launch" className={H2}>
                {HOME_WORDS.launchTitle}
              </h2>
              <p className={`mt-4 max-w-[30rem] ${LEAD}`}>{HOME_WORDS.launchLine}</p>
              {/* The price beside the action (15 Dec): the sentence Home's last answer says, from the plans' own numbers. */}
              <p className={`mt-3 max-w-[30rem] ${LEAD}`}>
                {pricingAnswer()}{' '}
                <TextLink href={PRICING_HREF}>{HOME_WORDS.cost.link}</TextLink>
                .
              </p>
            </div>
            <EarlyAccessForm />
          </div>
        </section>
      ) : null}
    </div>
  );
}

/**
 * The states a post can be in, as the app shows them: its own state badges on sample posts. Drawn out of the tab
 * order, with one sentence for screen readers and a visible "Sample posts." under it.
 */
function PostStates({ network }: { network: Parameters<typeof NetworkIcon>[0]['network'] }) {
  const words = HOME_WORDS.sample;
  const name = RULES[network].name;
  return (
    <figure className="m-0">
      <div aria-hidden="true" inert className="overflow-hidden rounded-panel bg-card text-body shadow-lift">
        <ul className="divide-y">
          {words.rows.map((row) => (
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
              <p className="font-semibold">{words.failedAt}</p>
              <p className="text-ink-secondary">{words.refused(name)}</p>
              <span className="mt-2.5 inline-flex h-8 cursor-default items-center rounded-lg border border-input-edge/60 bg-card px-3 font-semibold">{words.tryAgain(name)}</span>
            </div>
            <StateBadge state="failed" />
          </li>
        </ul>
      </div>
      <figcaption className="mt-3 text-xs text-muted-foreground">
        <span aria-hidden="true">{words.caption}</span>
        <span className="sr-only">{words.captionForReaders}</span>
      </figcaption>
    </figure>
  );
}
