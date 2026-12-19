'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { fetchCheckoutPlan } from '@/lib/plan-checkout';
import { useSession } from '@/lib/session-store';

export function SettingsBillingLink() {
  const { me } = useSession();
  const account = me?.accountId;
  const [allowedAccount, setAllowedAccount] = useState<string | null>(null);

  useEffect(() => {
    if (!account) return;
    let active = true;
    setAllowedAccount(null);
    void fetchCheckoutPlan(account).then((status) => {
      if (active && status.plan !== null) setAllowedAccount(account);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [account]);

  if (!account || account !== allowedAccount) return null;
  return <Button asChild variant="secondary"><Link href="/settings/plan">{'Plan & billing'}</Link></Button>;
}
