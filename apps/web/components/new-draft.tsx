'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { Composer } from './composer';

/**
 * A blank draft. Once it is saved, the address changes to the draft's own but
 * this screen stays, so "New draft" would otherwise show the same draft again.
 * Each new arrival at the new-draft address therefore gets a fresh composer.
 */
export function NewDraft() {
  const path = usePathname();
  // A suggested time in the Calendar opens a new post at that time (`?at=`): its Schedule button offers it.
  const asked = Date.parse(useSearchParams().get('at') ?? '');
  const arrivals = useRef({ count: 0, wasHere: true });
  const here = path === '/drafts/new';
  if (here && !arrivals.current.wasHere) arrivals.current.count += 1;
  arrivals.current.wasHere = here;
  return <Composer key={arrivals.current.count} startAt={Number.isNaN(asked) ? null : asked} />;
}
