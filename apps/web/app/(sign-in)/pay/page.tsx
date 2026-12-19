import type { Metadata } from 'next';
import { PaymentLink } from '@/components/payment-link';
import { SignInCard } from '@/components/sign-in/pieces';
import { paymentLinkTransaction } from '@/lib/payment-link';
import { sandboxClientToken } from '@/lib/plan-checkout';

export const metadata: Metadata = { title: 'Sandbox checkout', robots: { index: false, follow: false } };

export default async function PayPage({ searchParams }: {
  searchParams: Promise<{ _ptxn?: string | string[] }>;
}) {
  const { _ptxn } = await searchParams;
  const token = sandboxClientToken(process.env.PADDLE_SANDBOX_CLIENT_TOKEN);
  const transactionId = paymentLinkTransaction(_ptxn);

  return (
    <SignInCard title="Sandbox checkout">
      {token && transactionId ? <PaymentLink token={token} transactionId={transactionId} /> : (
        <p className="text-ink-secondary">This sandbox payment link is unavailable.</p>
      )}
    </SignInCard>
  );
}
