'use client';

import type { Post } from '@builtiz/contracts';
import { useMemo, useRef } from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import type { Panel } from '../../lib/calendar-address';
import { Composer, type ComposerPanel } from '../composer';

/**
 * A post, a draft or a new post, open over the Calendar in a panel. The Calendar stays behind it on the same view,
 * date and scroll; the address names what is open, so Back closes it and a reload opens it again. The composer in
 * it is the one Write uses, with all its rules (lib/draft-saver.ts).
 */
export function PostPanel({
  panel,
  onClose,
  onCreated,
  onScheduled,
}: {
  panel: Panel;
  onClose: () => void;
  /** A new post was saved for the first time: the address now names its draft. */
  onCreated: (draftId: string) => void;
  onScheduled: (post: Post) => void;
}) {
  // A new post that gets its id stays the same composer: the address changes under it, the typing goes on.
  const born = useRef<{ key: string; draftId: string } | null>(null);
  const isBorn = panel.kind === 'post' && born.current?.draftId === panel.draftId;
  const key = panel.kind === 'new' ? `new ${panel.at ?? 'next'}` : isBorn ? born.current!.key : panel.draftId;
  const inPanel: ComposerPanel = useMemo(
    () => ({
      onClose,
      onCreated: (draftId) => {
        born.current = { key, draftId };
        onCreated(draftId);
      },
      onScheduled,
    }),
    [key, onClose, onCreated, onScheduled],
  );
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent title={panel.kind === 'new' || isBorn ? 'New post' : 'Post'}>
        <Composer key={key} draftId={panel.kind === 'post' && !isBorn ? panel.draftId : undefined} startAt={panel.kind === 'new' ? panel.at : undefined} panel={inPanel} />
      </SheetContent>
    </Sheet>
  );
}
