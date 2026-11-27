import type { Metadata } from 'next';
import { A, LegalPage, List, P, type LegalSection } from '@/components/site/legal-page';
import { CONTACT_EMAIL, FEATURES } from '@/lib/site-claims';

/**
 * The refund policy (builtiz.com/refunds): a full refund within 14 days of a first payment (decision 5b, 25 Nov
 * 2026). Paddle refunds the payment once `FEATURES.billing` is on; until then the page says there are no paid plans.
 */
export const metadata: Metadata = {
  title: 'Refund policy',
  description: 'A full refund within 14 days of your first payment for a Builtiz plan.',
  alternates: { canonical: '/refunds' },
};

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
      title: 'After 14 days',
      body: (
        <List>
          <li>Builtiz does not refund later payments.</li>
          <li>You can cancel at any time. You keep the plan until the end of the time you paid for, and you pay nothing more.</li>
        </List>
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
      title="Refund policy"
      effective="2026-11-26"
      summary={{
        title: 'In short',
        body: FEATURES.billing ? (
          <P>A full refund within 14 days of your first payment. No reason needed.</P>
        ) : (
          <P>Builtiz has no paid plans yet. Once it has, this policy applies: a full refund within 14 days of your first payment.</P>
        ),
      }}
      sections={sections}
    />
  );
}
