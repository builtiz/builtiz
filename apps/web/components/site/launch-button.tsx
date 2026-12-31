'use client';

import { cn } from '@/lib/utils';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { buttonVariants } from '@/components/ui/button';
import { EARLY_ACCESS_FIELD_ID, EARLY_ACCESS_ID } from '@/lib/early-access';

export function StartFreeLink({ href, className, main }: { href: string; className: string; main?: boolean }) {
  return (
    <a href={href} data-slot="button" data-main={main || undefined} className={className} onClick={() => siteEvent(SITE_EVENTS.signupClicked)}>
      Start free
    </a>
  );
}

// Keep launch links usable before hydration and focus the email field when it is on this page.
export function goToLaunchForm(event: MouseEvent<HTMLAnchorElement>) {
  siteEvent(SITE_EVENTS.launchClicked);
  const field = document.getElementById(EARLY_ACCESS_FIELD_ID);
  if (!field) return;
  event.preventDefault();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(EARLY_ACCESS_ID)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  field.focus({ preventScroll: true });
  history.replaceState(null, '', `#${EARLY_ACCESS_ID}`);
}

export function LaunchButton({ startHref }: { startHref: string | null }) {
  const className = cn(
    buttonVariants(),
    'h-11 rounded-[10px] px-3.5 text-lead font-semibold shadow-main max-[22rem]:px-2 sm:px-4',
  );

  if (startHref) return <StartFreeLink href={startHref} className={className} />;

  return (
    <Link
      data-slot="button"
      href={`/#${EARLY_ACCESS_ID}`}
      onClick={goToLaunchForm}
      className={className}
    >
      <span>Email me<span className="max-[24rem]:sr-only"> at launch</span></span>
    </Link>
  );
}

export function LaunchReminder({ className }: { className?: string }) {
  return <Link className={className} href={`/#${EARLY_ACCESS_ID}`} onClick={goToLaunchForm}>Get a launch reminder</Link>;
}
