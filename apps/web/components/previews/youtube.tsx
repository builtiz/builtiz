'use client';

import { RULES } from '@builtiz/connectors/rules';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { previewOf } from '../../lib/network-words';
import { shownName } from '../../lib/shown-name';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/**
 * How a post looks on YouTube's watch page: the video's title in bold under the video, the channel beside its
 * picture, then the description with every line break kept. Words past YouTube's 5,000 are marked as not posted.
 * The video itself is drawn by the composer above the previews, so this shows its place only (`extra`).
 */
export function YoutubePreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  const { shown, cut } = previewOf('youtube', item.words, item.account?.textMax);
  const network = RULES.youtube.name;
  const title = item.videoTitle?.trim();
  return (
    <article aria-label={`${network} preview`} className={cn('flex min-w-0 flex-col gap-2 rounded-[10px] border bg-card p-3', className)}>
      {extra}
      <p dir="auto" className={cn('font-semibold leading-snug [overflow-wrap:break-word]', title ? 'text-foreground' : 'text-muted-foreground')}>{title || 'The title shows here.'}</p>
      <div className="flex min-w-0 items-center gap-2">
        <AccountPicture network="youtube" avatarUrl={item.account?.avatarUrl} size="row" />
        <span className="truncate text-sm font-semibold text-foreground">{item.account ? shownName({ ...item.account, network: 'youtube' }) : network}</span>
      </div>
      {item.words.trim() === '' ? (
        <p className="text-muted-foreground">The description shows here as you write.</p>
      ) : (
        <p dir="auto" className="whitespace-pre-wrap rounded-md bg-muted p-2 text-sm text-foreground [overflow-wrap:break-word]">
          {shown}
          {cut ? (
            <>
              <span className="sr-only">{` Over the ${network} limit, not posted: `}</span>
              <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">{cut}</span>
            </>
          ) : null}
        </p>
      )}
    </article>
  );
}
