'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { useDrafts } from '@/lib/drafts-store';
import { usePostCounts } from '@/lib/posts-store';
import { firstPostHelpAvailable } from '@/lib/first-post-help';
import { Composer, type StarterAction } from './composer';
import { ImportDemo } from './import-demo';
import { FirstPostHelp } from './first-post-help';

/**
 * A blank draft. Once it is saved, the address changes to the draft's own but
 * this screen stays, so "New draft" would otherwise show the same draft again.
 * Each new arrival at the new-draft address therefore gets a fresh composer.
 */
export function NewDraft() {
  const starter = useRef<StarterAction>(null);
  const path = usePathname();
  const drafts = useDrafts();
  const { counts } = usePostCounts();
  // A suggested time in the Calendar opens a new post at that time (`?at=`): its Schedule button offers it.
  const query = useSearchParams();
  const asked = Date.parse(query.get('at') ?? '');
  const arrivals = useRef({ count: 0, wasHere: true });
  const here = path === '/drafts/new';
  if (here && !arrivals.current.wasHere) arrivals.current.count += 1;
  arrivals.current.wasHere = here;
  return (
    <>
      {here && query.get('from') === 'demo' ? <ImportDemo /> : here && firstPostHelpAvailable(drafts, counts) ? <FirstPostHelp showExamples={query.get('examples') === '1'} insert={(text) => starter.current?.(text) ?? false} /> : null}
      <Composer starterRef={starter} key={arrivals.current.count} startAt={Number.isNaN(asked) ? null : asked} />
    </>
  );
}
