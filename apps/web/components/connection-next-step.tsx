'use client';

import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';
import { connectionNextStep } from '@/lib/connection-next-step';
import { currentAccount } from '@/lib/current-account';
import { useDrafts } from '@/lib/drafts-store';
import { usePostCounts } from '@/lib/posts-store';
import { connectedOf } from '@/lib/social-accounts';
import { useSocialAccounts } from '@/lib/social-accounts-store';
import { Button } from './ui/button';

export function ConnectionNextStep() {
  const social = useSocialAccounts();
  const drafts = useDrafts();
  const { counts } = usePostCounts();
  if (social.status !== 'ready' || social.owner !== currentAccount() || !social.turnedOn) return null;
  const connected = connectedOf(social.accounts);
  if (!connected.length || connected.length !== social.accounts.length) return null;
  const next = connectionNextStep(drafts, counts);
  if (!next) return null;
  return (
    <section aria-label="Next step" className="flex w-full max-w-column flex-wrap items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-card sm:px-[22px] xl:max-w-accounts">
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="flex size-7 items-center justify-center rounded-full bg-posted"><Check aria-hidden className="size-4" /></span>
        {connected.length === 1 ? 'Account connected' : 'Accounts connected'}
      </h2>
      <Button className="h-11 max-sm:w-full" asChild>
        <Link href={next.href}>{next.label} <ArrowRight aria-hidden /></Link>
      </Button>
    </section>
  );
}
