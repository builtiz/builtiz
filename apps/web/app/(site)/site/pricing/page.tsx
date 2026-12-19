import type { Metadata } from 'next';
import { PenLine, Send } from 'lucide-react';
import { GuideIntro } from '@/components/site/guide-intro';
import { HelpRow } from '@/components/site/guide-help';
import { shownAssistants } from '@/lib/site-assistants';
import { ChoiceOfTwo, Either } from '@/components/site/choice-of-two';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { buttonVariants } from '@/components/ui/button';
import { PlanTable } from '@/components/site/plan-table';
import { H2, H2_REFERENCE, LEAD } from '@/components/site/site-pieces';
import { closedLine, emailListOpen, phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { type BillingPeriod, freeNetworks, periodAnnouncement, periodNote, planColumns, planRows, pricingNotice, pricingQuestions, pricingStatus, PRICING_WORDS, xLimitLines, yearlyLabel } from '@/lib/site-pricing';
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

const SMALL = 'text-body text-ink-secondary';

export default function PricingPage() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const emailList = prelaunch && emailListOpen();
  const checkoutOpen = pricingStatus() === 'open';
  const notice = checkoutOpen ? null : pricingNotice({ prelaunch, emailList });
  const registration = closedLine({ prelaunch, emailList });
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

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(pricingStructuredData(siteOrigin(siteHost))) }} /> : null}
      <article className="pt-4 pb-16 sm:pt-6 lg:pb-24">
        <GuideIntro source={<PenLine className="size-7" />} destination={<Send className="size-6" />}>
          <h1 className="text-hero-phone text-balance sm:text-hero">{words.h1}</h1>
          <p className={`mt-3 ${LEAD}`}>{words.lead}</p>
          {notice ? (
            <p className="mt-3 text-title leading-7 text-ink-secondary">
              <strong className="font-semibold text-foreground">{notice.strong}</strong> {notice.rest}
              {notice.email ? <> <TextLink href={`#${EARLY_ACCESS_ID}`}>Leave your email</TextLink>.</> : null}
            </p>
          ) : registration ? (
            <p className="mt-3 text-title leading-7 text-ink-secondary">
              {registration.words}
              {registration.email ? <> <TextLink href={`#${EARLY_ACCESS_ID}`}>Leave your email</TextLink>.</> : null}
            </p>
          ) : null}
        </GuideIntro>

        <section aria-labelledby="plans" className="group/choice mt-7 sm:mt-9">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="plans" className={H2_REFERENCE}>Compare plans</h2>
            <ChoiceOfTwo name="billing" legend="How often you pay" first={{ value: 'month', label: 'Monthly' }} second={{ value: 'year', label: 'Yearly', hint: yearlyLabel() }} />
          </div>
          <div className="mt-4">
            <PlanTable
              caption="What each plan costs and includes"
              columns={columns}
              actions={actions}
              rows={planRows()}
              corner={
                <>
                  {words.currency}
                  <span className="mt-0.5 block text-body">{words.tax}</span>
                  <span className="block min-h-10 text-body lg:min-h-5">
                    <Either first={null} second={words.yearlyOnce} />
                  </span>
                </>
              }
            />
          </div>
          {/* Under 768 px the column heads have no room for their small line: said here, in the room of two lines. */}
          <p className={`mt-4 min-h-10 px-1 text-pretty md:hidden ${SMALL}`}>
            <Either first={periodNote('month')} second={periodNote('year')} />
          </p>
          <p className={`mt-1 px-1 md:hidden ${SMALL}`}>
            {words.currency} {words.tax}
          </p>
          {/* For a screen reader: the prices change on the page with no other sign. */}
          <p role="status" className="sr-only">
            <Either first={periodAnnouncement('month')} second={periodAnnouncement('year')} />
          </p>
        </section>

        <div className="mt-6 grid gap-5 rounded-3xl bg-card p-5 shadow-card sm:gap-8 sm:p-7 lg:grid-cols-2">
          <section aria-labelledby="included">
            <h2 id="included" className="text-step">Included on Free</h2>
            <p className="mt-2 text-lead leading-6 text-ink-secondary">
              Schedule posts on {freeNetworks()}. <TextLink href="/networks">See network guides</TextLink>.
            </p>
            {shownAssistants().length ? (
              <p className="mt-2 text-lead leading-6 text-ink-secondary">
                Use your existing <TextLink href="/assistants">AI assistant</TextLink>. No extra AI fees from Builtiz.
              </p>
            ) : null}
          </section>
          <section aria-labelledby="x-limit" className="border-input-edge/30 max-lg:border-t max-lg:pt-5 lg:border-l lg:pl-8">
            <h2 id="x-limit" className="scroll-mt-24 text-step">{words.xTitle}</h2>
            {xLimitLines().map((line) => <p key={line} className="mt-2 text-lead leading-6 text-ink-secondary">{line}</p>)}
          </section>
        </div>

        <section aria-labelledby="questions" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
          <div>
            <h2 id="questions" className={H2_REFERENCE}>Questions</h2>
            <p className="mt-3 max-w-[20rem] text-lead leading-6 text-ink-secondary">{words.refund}</p>
            <p className="mt-2 text-lead"><TextLink href="/refunds">Read the refund policy</TextLink></p>
          </div>
          <div className="min-w-0 divide-y divide-input-edge/30 border-b border-input-edge/30 lg:-mt-3">
            {pricingQuestions().map(({ q, a }) => <HelpRow key={q} title={q}>{a}</HelpRow>)}
            <div id="promise" className="scroll-mt-24">
              <HelpRow title={words.promise}>{words.promiseWhile} {words.promiseX} {words.promiseYearly}</HelpRow>
            </div>
          </div>
        </section>

        {emailList ? (
          <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="mt-12 scroll-mt-24 sm:mt-16">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-panel bg-card px-6 py-10 shadow-lift sm:px-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-center lg:gap-20">
              <div>
                <h2 id="launch" className={H2}>
                  {words.launchTitle}
                </h2>
                <p className={`mt-4 max-w-[30rem] ${LEAD}`}>{words.launchLine}</p>
              </div>
              <EarlyAccessForm />
            </div>
          </section>
        ) : null}
      </article>
    </>
  );
}
