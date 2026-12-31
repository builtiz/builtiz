import type { Metadata } from 'next';
import { A, LegalPage, List, P, type LegalSection } from '@/components/site/legal-page';
import { CONTACT_EMAIL, FEATURES } from '@/lib/site-claims';
import { CANCEL_CONSEQUENCES, CANCEL_FALLBACK, CANCEL_PLAN_PATH, CANCEL_ROUTE_LABEL, CANCEL_ROUTE_PREFIX, CANCEL_ROUTE_SUFFIX, CANCEL_TIMING } from '@/lib/site-cancellation';
import { pageMetadata } from '@/lib/site-map';
import { readSiteSettings } from '@/lib/site-host';

/**
 * The refund policy (builtiz.com/refunds): a full refund within 14 days of a first payment (decision 5b, 25 Nov
 * 2026), and for a yearly plan the unused months if its X limits go down (decided 11 Dec 2026). Paddle refunds the payment
 * once `FEATURES.billing` is on; until then the page says plans cannot be paid for yet.
 */
export const metadata: Metadata = pageMetadata('/refunds');

const { appUrl } = readSiteSettings(process.env);

export default function RefundsPage() {
  const hello = <A href={`mailto:${CONTACT_EMAIL}?subject=Refund`}>{CONTACT_EMAIL}</A>;

  const sections: LegalSection[] = [
    {
      id: 'first-payment',
      title: 'Within 14 days',
      body: (
        <>
          <P>Ask within 14 days of your first payment for a Builtiz plan, and you get a full refund. You do not need to give a reason.</P>
          {FEATURES.billing ? <P>Paddle, which sells Builtiz plans, returns the money to the payment method you used. Your plan ends then.</P> : null}
        </>
      ),
    },
    {
      id: 'how',
      title: 'How to ask',
      body: <P>Write to {hello} from the address you sign in with. Builtiz answers within 2 business days.</P>,
    },
    {
      id: 'later',
      title: 'Cancellation and later payments',
      body: (
        <List>
          <li>Builtiz does not refund later payments, except as the next section says.</li>
          <li>
            {CANCEL_ROUTE_PREFIX}<A href={`${appUrl ?? ''}${CANCEL_PLAN_PATH}`}>{CANCEL_ROUTE_LABEL}</A>{CANCEL_ROUTE_SUFFIX} {CANCEL_FALLBACK}{' '}
            {CANCEL_TIMING} {CANCEL_CONSEQUENCES}
          </li>
          <li>To ask Builtiz to remove your account and its data, follow the <A href="/data-deletion">account deletion steps</A>.</li>
        </List>
      ),
    },
    {
      id: 'x-limits',
      title: 'Yearly plans and X limits',
      body: (
        <P>
          X limits can change if X changes its prices, with 30 days' notice. If yours go down while you pay yearly, you can ask for a refund of the unused
          months. <A href="/pricing">Pricing</A> says what each plan includes.
        </P>
      ),
    },
    {
      id: 'law',
      title: 'Your rights by law',
      body: (
        <P>
          If the law where you are gives you more than this policy, you get that too. The <A href="/terms">terms of service</A> say more about paying for
          Builtiz.
        </P>
      ),
    },
  ];

  return (
    <LegalPage
      art="refunds"
      title="Refund policy"
      effective="2026-12-11"
      summary={{
        title: 'In short',
        body: FEATURES.billing ? (
          <P><A href="#how">Request a full refund</A> within 14 days of your first payment. No reason needed. See <A href="#later">how cancellation works</A>.</P>
        ) : FEATURES.plansShown ? (
          <P>Paid plans aren’t available yet. When they open, you can <A href="#how">request a full refund</A> within 14 days of your first payment. See <A href="#later">how cancellation works</A>.</P>
        ) : (
          <P>Builtiz has no paid plans yet. Once it has, this policy applies: a full refund within 14 days of your first payment.</P>
        ),
      }}
      sections={sections}
    />
  );
}
