import type { Metadata } from 'next';
import { PaymentLink } from '@/components/payment-link';
import { quietLink, SignInCard } from '@/components/sign-in/pieces';
import { SitePages } from '@/components/sign-in/site-pages';
import { paymentLinkTransaction } from '@/lib/payment-link';
import { checkoutForPurchase, readWebBilling } from '@/lib/billing-config';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false, follow: false } };

export default async function PayPage({ searchParams }: {
  searchParams: Promise<{ _ptxn?: string | string[] }>;
}) {
  const { _ptxn } = await searchParams;
  const billing = readWebBilling(process.env);
  const sandbox = billing?.mode === 'sandbox';
  const transactionId = paymentLinkTransaction(_ptxn);
  const site = process.env.BUILTIZ_SITE_URL;

  if (_ptxn === undefined && site && !sandbox) {
    return (
      <>
        <SignInCard title="Checkout">
          <p>Builtiz helps you write, preview and schedule posts across your social accounts.</p>
          <p className="text-ink-secondary">
            {checkoutForPurchase(billing) ? 'Check your plan page for available payment options.' : 'New payments are currently unavailable.'}
          </p>
          <p>Check your plan and any past payments before trying another payment. Sign in with the account you used for checkout.</p>
          <a href="/settings/plan" referrerPolicy="no-referrer" className={quietLink}>Check my plan</a>
        </SignInCard>
        <SitePages supportHref={`${site}/support`} />
      </>
    );
  }

  return (
    <SignInCard title={sandbox ? 'Sandbox checkout' : 'Checkout'}>
      {billing?.checkout && transactionId ? <PaymentLink key={transactionId} checkout={billing.checkout} transactionId={transactionId} /> : (
        <>
          <p className="text-ink-secondary">{sandbox ? 'This sandbox payment link is unavailable.' : 'This payment link is unavailable.'}</p>
          <p>Check your plan before trying another payment. Sign in with the account you used for checkout.</p>
          <a href="/settings/plan" referrerPolicy="no-referrer" className={quietLink}>Check my plan</a>
        </>
      )}
    </SignInCard>
  );
}
