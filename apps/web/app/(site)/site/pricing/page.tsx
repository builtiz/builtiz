import type { Metadata } from 'next';
import Link from 'next/link';
import { ChoiceOfTwo, Either } from '@/components/site/choice-of-two';
import { EarlyAccessForm } from '@/components/site/early-access-form';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { PlanTable } from '@/components/site/plan-table';
import { Question, Questions } from '@/components/site/questions';
import { emailListOpen, phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { periodAnnouncement, periodNote, planColumns, planRows, pricingNotice, pricingQuestions, pricingStatus, PRICING_WORDS, xLimitLines, yearlyLabel } from '@/lib/site-pricing';
import { pageMetadata } from '@/lib/site-seo';
import { jsonLd, pricingStructuredData } from '@/lib/site-structured-data';

/**
 * Pricing (builtiz.com/pricing, docs/site-guide.md "Pricing"): the plans in one table, then why X is counted apart,
 * the price promise, and the questions. Every number comes from lib/site-pricing.ts, which reads what the API
 * enforces. Monthly or Yearly is chosen with no code: both prices are in the HTML and CSS shows one.
 *
 * While plans cannot be paid for (`pricingStatus() === 'before'`) the page has no button on a plan and says so under
 * the lead; before launch it ends with the same "Email me at launch" form as the home page.
 */
export const metadata: Metadata = pageMetadata('/pricing');

const siteHost = readSiteSettings(process.env).siteHost;

const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-statement';
const LEAD = 'text-title leading-7 text-ink-secondary';
const LINK = 'font-medium text-link underline underline-offset-2 hover:text-foreground';
const SMALL = 'text-body text-ink-secondary';

export default function PricingPage() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const emailList = prelaunch && emailListOpen();
  const notice = pricingStatus() === 'before' ? pricingNotice({ prelaunch, emailList }) : null;
  const words = PRICING_WORDS;

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(pricingStructuredData(siteOrigin(siteHost))) }} /> : null}
      <div className="pt-8 sm:pt-12">
        <header className="max-w-[44rem]">
          <h1 className="text-hero-phone font-extrabold sm:text-hero">{words.h1}</h1>
          <p className={`mt-5 max-w-[38rem] ${LEAD}`}>
            {words.leadBefore}{' '}
            <Link href="/" className={LINK}>
              {words.leadLink}
            </Link>
            . {words.leadAfter}
          </p>
          {notice ? (
            <p className={`mt-4 max-w-[38rem] ${LEAD}`}>
              <strong className="font-semibold text-foreground">{notice.strong}</strong> {notice.rest}
              {notice.email ? (
                <>
                  {' '}
                  <a href={`#${EARLY_ACCESS_ID}`} className={LINK}>
                    Leave your email
                  </a>{' '}
                  {words.noticeEmail}
                </>
              ) : null}
            </p>
          ) : null}
        </header>

        <section aria-label="Plans" className="group/choice mt-10 sm:mt-12">
          <ChoiceOfTwo name="billing" legend="How often you pay" first={{ value: 'month', label: 'Monthly' }} second={{ value: 'year', label: 'Yearly', hint: yearlyLabel() }} />
          <div className="mt-4">
            <PlanTable
              caption="What each plan costs and includes"
              columns={planColumns()}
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

        <div className="grid grid-cols-[minmax(0,1fr)] gap-12 py-14 lg:grid-cols-2 lg:gap-24 lg:py-16">
          <section aria-labelledby="x-limit">
            <h2 id="x-limit" className="text-step font-bold sm:text-display">
              {words.xTitle}
            </h2>
            {xLimitLines().map((line) => (
              <p key={line} className={`mt-3 max-w-[34rem] ${LEAD}`}>
                {line}
              </p>
            ))}
          </section>
          <section aria-labelledby="promise">
            <h2 id="promise" className="max-w-[26rem] text-step font-bold sm:text-display">
              {words.promise}
            </h2>
            <p className={`mt-3 max-w-[34rem] ${LEAD}`}>
              {words.promiseWhile} {words.promiseX} {words.promiseYearly}
            </p>
            <p className={`mt-3 max-w-[34rem] ${LEAD}`}>
              {words.refund} The{' '}
              <Link href="/refunds" className={LINK}>
                refund policy
              </Link>{' '}
              says how.
            </p>
          </section>
        </div>

        <section aria-labelledby="questions" className="border-t border-input-edge/30 pt-12 pb-14 lg:pb-16">
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <div className="mt-8">
            <Questions columns={2}>
              {pricingQuestions().map((one) => (
                <Question key={one.q} q={one.q}>
                  {one.a}
                </Question>
              ))}
            </Questions>
          </div>
        </section>

        {emailList ? (
          <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="pb-20 sm:pb-28">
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
        ) : (
          <div className="pb-8" />
        )}
      </div>
    </>
  );
}
