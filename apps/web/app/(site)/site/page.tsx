import { HomeExample } from '@/components/site/home-example';
import type { Metadata } from 'next';
import Image from 'next/image';
import { DeliveryExample } from '@/components/site/delivery-example';
import { Demo } from '@/components/site/demo';
import { Question, Questions } from '@/components/site/questions';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { serverAddress } from '@/lib/assistants';
import { assistantRows } from '@/lib/site-assistant-pages';
import {
  emailListOpen,
  HOME_WORDS,
  liveNetworkNames,
  networksSentence,
  reviewNetworks,
  networksAnswer,
  phaseFrom,
  PRODUCT_LINES,
  soonAnswer,
} from '@/lib/site-claims';
import { demoNetworks } from '@/lib/site-demo';
import { canPreviewSchedule } from '@/lib/site-demo-schedule';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { networkPages } from '@/lib/site-networks';
import { RULES } from '@builtiz/connectors/rules';
import { PLANS } from '@/lib/site-prices';
import { dailyAssistantExample, monthlyPostingExample, PRICING_HREF, pricingAnswer, pricingStatus } from '@/lib/site-pricing';
import { homeStructuredData, jsonLd } from '@/lib/site-structured-data';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';
import captureList from '@/lib/site-captures.json';
import { numbersFont } from '@/components/site/numbers-font';
import { TextLink } from '@/components/site/text-link';
import { H2, LEAD } from '@/components/site/site-pieces';

/** Show one idea in two voices, or open the existing editor without sending a post. */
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
// Extend the background to the page edges without widening the scrollable document.
const AFTER_DEMO = `mb-16 border-y border-input-edge/25 bg-card py-12 shadow-[0_0_0_100vmax_var(--card)] [clip-path:inset(0_-100vmax)] sm:mb-section sm:py-16`;

export default function SiteHome() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  // The form takes addresses only once the privacy page exists; until then the page offers none.
  const emailList = emailListOpen();
  const live = liveNetworkNames();
  const pages = networkPages();
  const free = pages.filter((page) => !page.inReview && page.slug !== 'x');
  const restricted = networksSentence(reviewNetworks().map((id) => RULES[id].name));
  const networks = pages
    .filter((page) => !page.inReview)
    .map((page) => page.slug);
  const assistants = assistantRows(address).map((assistant) => assistant.id);
  const paidAvailable = pricingStatus() === 'open';
  const soon = soonAnswer(
    demoNetworks()
      .filter((one) => one.soon)
      .map((one) => one.name),
  );

  return (
    // `contents`: the wrapper only carries the numbers' font, and takes no part in the layout.
    <div className={`${numbersFont.variable} contents`}>
      {siteHost ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(homeStructuredData(siteOrigin(siteHost))) }}
        />
      ) : null}
      <section aria-labelledby="hero" className="pt-4 pb-12 sm:pt-7 sm:pb-16">
        <HomeExample
          headline={HOME_WORDS.marketingHeadline}
          subline={HOME_WORDS.subline}
          networks={networks}
          assistants={assistants}
          availability={
            <div className="mb-3 text-body text-ink-secondary">
              {prelaunch ? <strong className="text-foreground">{HOME_WORDS.closed}{' '}</strong> : null}
              <a className="font-semibold text-link underline underline-offset-4" href="#account-types">Check networks and limits</a>
            </div>
          }
          paidAvailable={paidAvailable}
        >
          <Demo intro={<h2 className={H2}>Preview your own post</h2>} />
        </HomeExample>
      </section>

      <section aria-labelledby="account-types" className={AFTER_DEMO}>
        <div className="grid items-start gap-6 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 id="account-types" className={H2}>{HOME_WORDS.destinations}</h2>
            <p className="mt-3 text-lead">
              {HOME_WORDS.free(prelaunch, PLANS.free.postsPerMonth, PLANS.free.socialAccountsPerNetwork)} {monthlyPostingExample()}
            </p>
            <ul className="mt-4 divide-y divide-input-edge/30">
              {free.map((page) => (
                <li key={page.slug} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-body">
                  <TextLink href={page.href}>{page.name}</TextLink>
                  <span className="text-ink-secondary">{page.destination}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-4 text-lead">
            <h3 className="text-step font-semibold">Other networks</h3>
            {networks.includes('x') ? <p><TextLink href="/networks/x">X</TextLink> {HOME_WORDS.xPaid} {!paidAvailable ? HOME_WORDS.paidClosed : null}</p> : null}
            {soon ? <p>{soon}</p> : null}
            {restricted ? <p>{HOME_WORDS.restricted(restricted)}</p> : null}
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <TextLink href="/networks">See setup and permissions</TextLink>
              <TextLink href="/pricing">Compare plans and X limits</TextLink>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="week" className={SECTION}>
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

      {canPreviewSchedule(['linkedin', 'discord']) ? (
        <section aria-labelledby="once" className={SECTION}>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-24">
            <div>
              <h2 id="once" className={H2}>
                {HOME_WORDS.deliveryTitle}
              </h2>
              <p className={`mt-4 max-w-[32rem] ${LEAD}`}>{PRODUCT_LINES.delivery}</p>
            </div>
            <DeliveryExample />
          </div>
        </section>
      ) : null}

      <section aria-labelledby="promises" className={SECTION}>
        <h2 id="promises" className={H2}>{HOME_WORDS.promisesTitle}</h2>
        <div className="mt-5 grid gap-6 text-lead md:grid-cols-2 md:gap-12">
          <div>
            <p>{HOME_WORDS.access}</p>
            <p className="mt-3">{HOME_WORDS.scheduling}</p>
          </div>
          <div>
            <p>{HOME_WORDS.chat}</p>
            <p className="mt-3">{dailyAssistantExample()}</p>
            <p className="mt-3">{HOME_WORDS.disconnect}</p>
            <p className="mt-3"><TextLink href="/assistants">Check assistant access and setup</TextLink></p>
          </div>
        </div>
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
                {networksAnswer(live, paidAvailable)}
                {soon ? ` ${soon}` : null} <TextLink href="/networks">See account types and preview access</TextLink>.
              </Question>
            ) : null}
            <Question q={HOME_WORDS.asksQ}>{PRODUCT_LINES.asks} {PRODUCT_LINES.promises.slice(1).join(' ')}</Question>
            <Question q={HOME_WORDS.demo.q}>{HOME_WORDS.demo.a}</Question>
            <Question q={HOME_WORDS.cost.q}>
              {pricingAnswer()} <TextLink href={PRICING_HREF}>{HOME_WORDS.cost.link}</TextLink>.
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
            </div>
            <EarlyAccessForm />
          </div>
        </section>
      ) : null}
    </div>
  );
}
