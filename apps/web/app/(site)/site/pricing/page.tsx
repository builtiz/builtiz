import type { Metadata } from 'next';
import { PenLine, Send } from 'lucide-react';
import { GuideIntro } from '@/components/site/guide-intro';
import { HelpRow } from '@/components/site/guide-help';
import { shownAssistants } from '@/lib/site-assistants';
import { CANCEL_PLAN_PATH, CANCEL_QUESTION, CANCEL_ROUTE_LABEL, CANCEL_ROUTE_PREFIX, CANCEL_ROUTE_SUFFIX, CANCEL_FALLBACK, CANCEL_TIMING, CANCEL_CONSEQUENCES } from '@/lib/site-cancellation';
import { ChoiceOfTwo, Either } from '@/components/site/choice-of-two';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { buttonVariants } from '@/components/ui/button';
import { PlanTable } from '@/components/site/plan-table';
import { PlanFit } from '@/components/site/plan-fit';
import { PLANS } from '@/lib/site-prices';
import { H2, H2_REFERENCE } from '@/components/site/site-pieces';
import { emailListOpen, liveNetworks, phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { type BillingPeriod, dailyAssistantExample, monthlyPostingExample, periodAnnouncement, planColumns, planRows, pricingNotice, pricingQuestions, pricingStatus, PRICING_WORDS, yearlyLabel } from '@/lib/site-pricing';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, pricingStructuredData } from '@/lib/site-structured-data';
import { TextLink } from '@/components/site/text-link';

/**
 * Pricing (builtiz.com/pricing, docs/site-guide.md "Pricing"): the plans in one table, then why X is counted apart,
 * the price promise, and the questions. Every number comes from lib/site-pricing.ts, which reads what the API
 * enforces. Monthly or Yearly is chosen with no code: both prices are in the HTML and CSS shows one.
 *
 * The page says separately whether people can register and whether paid plans are available. Before launch
 * it ends with the same email form as the home page.
 */
export const metadata: Metadata = pageMetadata('/pricing');

const { siteHost, appUrl } = readSiteSettings(process.env);

export default function PricingPage() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const emailList = prelaunch && emailListOpen();
  const status = pricingStatus();
  const checkoutOpen = status === 'open';
  const notice = checkoutOpen ? null : pricingNotice({ prelaunch, emailList });
  const columns = planColumns();
  const actions = columns.map(({ name, label }) => {
    if (name === 'free') {
      return prelaunch ? null : (
        <a data-main className={buttonVariants({ className: 'min-h-11 w-full px-1 text-center whitespace-normal' })} href={`${appUrl ?? ''}/create-account`}>
          Start free
        </a>
      );
    }
    if (!checkoutOpen) return null;
    const link = (interval: BillingPeriod) => (
      <a
        aria-label={`Choose ${label}, ${interval === 'month' ? 'monthly' : 'yearly'} billing`}
        className={buttonVariants({ variant: 'outline', className: 'min-h-11 w-full px-1 text-center whitespace-normal' })}
        href={`${appUrl ?? ''}/settings/plan?plan=${name}&interval=${interval}`}
      >
        Choose {label}
      </a>
    );
    return <Either first={link('month')} second={link('year')} />;
  });
  const words = PRICING_WORDS;
  const hasAssistants = shownAssistants().length > 0;

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(pricingStructuredData(siteOrigin(siteHost))) }} /> : null}
      <article className="pt-4 pb-16 sm:pt-6 lg:pb-24">
        <GuideIntro source={<PenLine className="size-7" />} destination={<Send className="size-6" />}>
          <h1 className="text-hero-phone text-balance sm:text-hero">{words.h1}</h1>
          {notice ? (
            <p className="mt-3 text-title leading-7 text-ink-secondary">
              <strong className="font-semibold text-foreground">{notice.strong}</strong>{notice.rest ? <> {notice.rest}</> : null}
            </p>
          ) : null}
        </GuideIntro>

        <section aria-labelledby="plans" className="group/choice mt-7 sm:mt-9">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="plans" className={H2_REFERENCE}>Compare plans</h2>
            <ChoiceOfTwo name="billing" legend="How often you pay" first={{ value: 'month', label: 'Monthly' }} second={{ value: 'year', label: 'Yearly', hint: yearlyLabel() }} />
          </div>
          <p className="mt-3 text-body text-ink-secondary">
            {words.currency} {words.tax} <Either first={null} second={words.yearlyOnce} />
          </p>
          <div className="mt-4">
            <PlanTable caption="What each plan costs and includes" columns={columns} actions={actions} rows={planRows()} />
          </div>
          {/* For a screen reader: the prices change on the page with no other sign. */}
          <p role="status" className="sr-only">
            <Either first={periodAnnouncement('month')} second={periodAnnouncement('year')} />
          </p>
        </section>

        <section aria-labelledby="counting-example" className="mt-6">
          <h2 id="counting-example" className="text-step">How posting limits work</h2>
          <dl className="mt-3 grid gap-x-6 gap-y-1 sm:gap-y-2 text-lead text-ink-secondary sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold text-foreground">Monthly posts</dt>
            <dd>
              {monthlyPostingExample()} Free includes {PLANS.free.postsPerMonth} posts a month across eligible networks.
              That is {Math.floor((PLANS.free.postsPerMonth ?? 0) / 3)} complete updates to three accounts.
            </dd>
            <dt className="mt-2 font-semibold text-foreground sm:mt-0">Accounts</dt>
            <dd>Account types and permissions vary by network. Connect your personal profile on LinkedIn.</dd>
            {hasAssistants ? (
              <>
                <dt className="mt-2 font-semibold text-foreground sm:mt-0">AI assistants</dt>
                <dd>{dailyAssistantExample()}</dd>
              </>
            ) : null}
            <dt className="mt-2 font-semibold text-foreground sm:mt-0">X</dt>
            <dd>
              <TextLink href="/networks/x">Posting on X</TextLink> requires a paid plan. {PRICING_WORDS.xFirstWeek} Use a separate draft with different wording for each X account.
            </dd>
          </dl>
          {hasAssistants ? (
            <p className="mt-3 text-body text-ink-secondary">
              No extra AI fees from Builtiz. Your assistant may require a paid plan.
            </p>
          ) : null}
        </section>

        <PlanFit
          networks={liveNetworks().map(({ network, name }) => ({ network, name }))}
          plans={columns.map((column) => ({ ...column, limits: PLANS[column.name] }))}
          prelaunch={prelaunch}
          paidAvailable={checkoutOpen}
          xFirstWeek={words.xFirstWeek}
        />

        <section aria-labelledby="questions" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
          <div>
            <h2 id="questions" className={H2_REFERENCE}>Questions</h2>
            <p className="mt-3 max-w-[20rem] text-lead leading-6 text-ink-secondary">{words.refund}</p>
            <p className="mt-2 text-lead"><TextLink href="/refunds">Read the refund policy</TextLink></p>
          </div>
          <div className="min-w-0 divide-y divide-input-edge/30 border-b border-input-edge/30 lg:-mt-3">
            {pricingQuestions(status, hasAssistants).map(({ q, a }) => q === CANCEL_QUESTION ? (
              <div id="cancel-plan" key={q} className="scroll-mt-24">
                <HelpRow title={q}>
                  {CANCEL_ROUTE_PREFIX}<TextLink href={`${appUrl ?? ''}${CANCEL_PLAN_PATH}`}>{CANCEL_ROUTE_LABEL}</TextLink>{CANCEL_ROUTE_SUFFIX}{' '}
                  {CANCEL_FALLBACK} {CANCEL_TIMING} {CANCEL_CONSEQUENCES}
                </HelpRow>
              </div>
            ) : <HelpRow key={q} title={q}>{a}</HelpRow>)}
            <div id="promise" className="scroll-mt-24">
              <HelpRow title={words.promise}>{words.promiseWhile} {words.promiseX} {words.promiseYearly}</HelpRow>
            </div>
          </div>
        </section>

        {emailList ? (
          <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="mt-12 scroll-mt-24 sm:mt-16">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-panel bg-card px-6 py-10 shadow-lift sm:px-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-center lg:gap-20">
              <h2 id="launch" className={H2}>{words.launchTitle}</h2>
              <EarlyAccessForm />
            </div>
          </section>
        ) : null}
      </article>
    </>
  );
}
