import type { Metadata } from 'next';
import Link from 'next/link';
import { SettingsPlan } from '@/components/settings-plan';
import { TopBar } from '@/components/top-bar';
import { Button } from '@/components/ui/button';
import { checkoutForPurchase, readWebBilling } from '@/lib/billing-config';
import { checkoutChoice } from '@/lib/plan-checkout';
import { legalLinks } from '@/lib/legal-links';

export const metadata: Metadata = { title: 'Plan & billing' };

export default async function PlanPage({ searchParams }: {
  searchParams: Promise<{ plan?: string | string[]; interval?: string | string[] }>;
}) {
  const { plan, interval } = await searchParams;
  const choice = checkoutChoice(plan, interval);
  const billing = readWebBilling(process.env);
  return (
    <>
      <TopBar title="Plan & billing">
        <Button asChild variant="secondary"><Link href="/settings">Back to settings</Link></Button>
      </TopBar>
      <SettingsPlan
        key={`${choice.plan}-${choice.billingInterval}`}
        initialChoice={choice}
        mode={billing?.mode ?? null}
        portalHref={billing?.portalHref ?? null}
        refundHref={legalLinks()?.refunds ?? null}
        checkoutConfig={checkoutForPurchase(billing)}
      />
    </>
  );
}
