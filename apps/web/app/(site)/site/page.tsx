import { NewAssistant } from '@/components/new-assistant';
import { AssistantMascot, featuredGuides } from '@/components/site/assistant-mascot';
import { DraftPair } from '@/components/site/draft-pair';
import { IntegrationLinks } from '@/components/site/integration-links';
import Link from 'next/link';
import Image from 'next/image';
import { buttonVariants } from '@/components/ui/button';
import { ArrowRight } from 'lucide-react';
import { AssistantLogo } from '@/components/assistant-logo';
import { StoryHeroArt } from '@/components/site/story-art';
import { Capabilities, NetworkExplorer, PublishingJourney } from '@/components/site/story-sections';
import css from './home.module.css';
import { HomeExample } from '@/components/site/home-example';
import type { Metadata } from 'next';
import { DeliveryExample } from '@/components/site/delivery-example';
import { GuideImage } from '@/components/site/guide-image';
import { Demo } from '@/components/site/demo';
import { Question, Questions } from '@/components/site/questions';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { isMcpAddress } from '@/lib/assistant-step';
import { serverAddress } from '@/lib/assistants';
import { assistantOrder } from '@/lib/assistant-search';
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
  PUBLISHED_RELEASE,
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
import calendarWeekTablet from '@/public/site/calendar-week-tablet.webp';
import { numbersFont } from '@/components/site/numbers-font';
import { TextLink } from '@/components/site/text-link';
import { H2, LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';

/** Show one idea in two voices, or open the existing editor without sending a post. */
export const metadata: Metadata = pageMetadata('/');

/** The site's own address, for the structured data; none on a copy with no site. */
const settings = readSiteSettings(process.env);
const siteHost = settings.siteHost;
/** Builtiz's address for assistants, read at build: an assistant's page, and so its row here, is drawn only with one. */
const address = serverAddress(settings.appUrl ?? '');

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
  const guides = assistantRows(address);
  const featured = featuredGuides(guides);
  const more = assistantOrder(guides.filter(guide => !featured.some(one => one.id === guide.id)));
  const assistants = guides.map((assistant) => assistant.id);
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
      <section aria-labelledby="hero" className="pt-4 pb-10 sm:pt-5 sm:pb-12">
        <HomeExample
          headline={HOME_WORDS.marketingHeadline}
          heroArt={<StoryHeroArt />}
          prelaunch={prelaunch}
          subline={HOME_WORDS.subline}
          networks={networks}
          assistants={assistants}
          availability={
            <div className="mb-3 text-body text-ink-secondary">
              {prelaunch ? <strong className="text-foreground">{HOME_WORDS.closed}{' '}</strong> : null}
              {prelaunch && PUBLISHED_RELEASE ? <Link className="mr-3 inline-block font-semibold text-link underline underline-offset-4" href="/docs/self-host">{HOME_WORDS.ownCopy}</Link> : null}
              <a className="font-semibold text-link underline underline-offset-4" href="#account-types">Check networks and limits</a>
            </div>
          }
          paidAvailable={paidAvailable}
        >
          <Demo intro={<h2 className={H2}>Preview your own post</h2>} />
        </HomeExample>
        <IntegrationLinks address={address} kind="networks" />
      </section>

      {isMcpAddress(address) && (
        <section id="try-assistants" className={css.assistantArea}>
          <section aria-label={guides.length ? 'Supported AI assistants' : 'AI assistant connections'} className={css.assistantSection}>
            <div className={css.assistantIntro}>
              <h2 id="home-ai-title" className={H2}>{HOME_WORDS.writingTitle}</h2>
              <p className={LEAD}>{HOME_WORDS.writingLead}</p>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                <Link href="/assistants" data-slot="button" className={buttonVariants({variant: 'secondary'})}>
                  Explore AI assistants <ArrowRight size={17} aria-hidden="true" />
                </Link>
                {guides.length > 0 && <a href="#assistant-sample" className={STANDALONE_LINK}>Try a sample with AI</a>}
                <a href="#write" className={STANDALONE_LINK}>Try the editor</a>
              </div>
            </div>
            <AssistantMascot guides={featured} />
            {more.length > 0 && (
              <div className={css.assistantCards}>
                {more.map(guide => (
                  <Link key={guide.id} href={guide.href} prefetch={false} className={css.assistantCard}>
                    <AssistantLogo id={guide.id} size="home" />
                    {guide.name}
                    <NewAssistant id={guide.id} decorative />
                  </Link>
                ))}
              </div>
            )}
          </section>
          {guides.length > 0 && <div id="assistant-sample"><DraftPair home /></div>}
          <details className={css.assistantAccess}>
            <summary className="cursor-pointer py-4 text-lead font-semibold">{HOME_WORDS.promisesTitle}</summary>
            <div className="grid gap-6 pb-5 text-body md:grid-cols-2 md:gap-12">
              <div>
                <p>{HOME_WORDS.access}</p>
                <p className="mt-3">{HOME_WORDS.scheduling}</p>
              </div>
              <div>
                <p>{HOME_WORDS.chat}</p>
                <p className="mt-3">{dailyAssistantExample()}</p>
                <p className="mt-3">{HOME_WORDS.disconnect}</p>
                <Link href="/assistants" className={`mt-3 ${STANDALONE_LINK}`}>
                  Check assistant access and setup
                </Link>
              </div>
            </div>
          </details>
        </section>
      )}

      <div className={css.storySection}><Capabilities /></div>

      <div className={css.storySection}><NetworkExplorer /></div>

      <section aria-labelledby="week" className={AFTER_DEMO}>
        <h2 id="week" className={H2}>
          {HOME_WORDS.weekTitle}
        </h2>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className={`max-w-[36rem] ${LEAD}`}>{PRODUCT_LINES.week}</p>
          <Link href="/tour" className={STANDALONE_LINK}>Take the product tour</Link>
        </div>
        <figure className="m-0 mt-7 rounded-[1.6rem] bg-linear-to-br from-[#efedff] to-[#dfe6ff] p-3 sm:p-7">
          {/* The whole window from 1024px, the seven days alone from 640px and four of them on a phone, each at a size that
              can be read. Only the one shown loads. */}
          <div className="mx-auto rounded-panel ring-1 ring-input-edge/40" style={{ maxWidth: calendarWeek.width / 2 }}>
            <GuideImage
              image={calendarWeek}
              capture="calendar-week"
              cuts={{
                tablet: { image: calendarWeekTablet, capture: 'calendar-week-tablet' },
                phone: { image: calendarWeekPhone, capture: 'calendar-week-phone' },
              }}
              label={HOME_WORDS.weekEnlarge}
            />
          </div>
          <figcaption className="mt-3 text-xs text-ink-secondary">{HOME_WORDS.weekCaption}</figcaption>
        </figure>
      </section>

      <div className={css.storySection}><PublishingJourney /></div>

      {canPreviewSchedule(['linkedin', 'discord']) ? (
        <section aria-labelledby="once" className={SECTION}>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-24">
            <div>
              <h2 id="once" className={H2}>
                {HOME_WORDS.deliveryTitle}
              </h2>
              <p className={`mt-4 max-w-[32rem] ${LEAD}`}>{PRODUCT_LINES.delivery}</p>
              <p className="mt-3"><Link href="/support#before-writing" className={STANDALONE_LINK}>What to check before trying again</Link></p>
            </div>
            <DeliveryExample />
          </div>
        </section>
      ) : null}

      <section aria-labelledby="account-types" className={SECTION}>
        <div className="grid items-start gap-6 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 id="account-types" className={H2}>{HOME_WORDS.destinations}</h2>
            <p className="mt-3 text-lead">
              {HOME_WORDS.free(prelaunch, PLANS.free.postsPerMonth, PLANS.free.socialAccountsPerNetwork)} {monthlyPostingExample()}
            </p>
            <ul className="mt-4 divide-y divide-input-edge/30">
              {free.map((page) => (
                <li key={page.slug} className="flex flex-wrap items-center justify-between gap-x-4 text-body">
                  <Link href={page.href} className={STANDALONE_LINK}>{page.name}</Link>
                  <span className="text-ink-secondary">{page.destination}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-4 text-lead">
            <h3 className="text-step font-semibold">Other networks</h3>
            {networks.includes('x') ? <p><Link href="/networks/x" className={STANDALONE_LINK}>X {HOME_WORDS.xPaid}</Link> {!paidAvailable ? HOME_WORDS.paidClosed : null}</p> : null}
            {soon ? <p>{soon}</p> : null}
            {restricted ? <p>{HOME_WORDS.restricted(restricted)}</p> : null}
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Link href="/networks" className={STANDALONE_LINK}>See setup and permissions</Link>
              <Link href="/pricing" className={STANDALONE_LINK}>Compare plans and X limits</Link>
              <Link href="/compare" className={STANDALONE_LINK}>Compare Builtiz with Postiz and Buffer</Link>
            </div>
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
              <Question q={HOME_WORDS.now.q}>
                {PUBLISHED_RELEASE ? <>{HOME_WORDS.now.ownCopy} <TextLink href="/docs/self-host">{HOME_WORDS.ownCopy}</TextLink>.{emailList ? ` ${HOME_WORDS.now.orList}` : null}</> : emailList ? HOME_WORDS.now.withList : HOME_WORDS.now.withoutList}
              </Question>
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
          <div className={css.launchPanel}>
            <div className={css.launchContent}>
              <h2 id="launch" className={H2}>
                {HOME_WORDS.launchTitle}
              </h2>
              <p className={`mt-3 max-w-[30rem] ${LEAD}`}>{HOME_WORDS.launchLine}</p>
              <EarlyAccessForm className="mt-5" />
            </div>
            <Image src="/brand/story/signup.webp" alt="" width={960} height={640} className={css.launchArt} sizes="(max-width: 640px) 200px, 360px" />
          </div>
        </section>
      ) : null}
    </div>
  );
}
