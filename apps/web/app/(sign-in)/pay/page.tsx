import type { Metadata } from 'next';
import { PaymentLink } from '@/components/payment-link';
import { SignInCard } from '@/components/sign-in/pieces';
import { paymentLinkTransaction } from '@/lib/payment-link';
import { readWebBilling } from '@/lib/billing-config';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false, follow: false } };

export default async function PayPage({ searchParams }: {
  searchParams: Promise<{ _ptxn?: string | string[] }>;
}) {
  const { _ptxn } = await searchParams;
  const billing = readWebBilling(process.env);
  const sandbox = billing?.mode === 'sandbox';
  const transactionId = paymentLinkTransaction(_ptxn);

  return (
    <SignInCard title={sandbox ? 'Sandbox checkout' : 'Checkout'}>
      {billing?.checkout && transactionId ? <PaymentLink checkout={billing.checkout} transactionId={transactionId} /> : (
        <p className="text-ink-secondary">{sandbox ? 'This sandbox payment link is unavailable.' : 'This payment link is unavailable.'}</p>
      )}
    </SignInCard>
  );
}
