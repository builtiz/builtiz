'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { previewOf } from '../../lib/network-words';
import { xHeader, xParts, xShownLink, type XPart } from '../../lib/x-preview';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/** Pieces of words drawn the way X draws them: every link X counts shortened, @names, #tags and $tags in blue. */
function Words({ parts }: { parts: XPart[] }) {
  return parts.map((part, index) =>
    part.mark === 'link' ? (
      <span key={index} className="text-link" title={part.text}>
        {xShownLink(part.text)}
      </span>
    ) : part.mark ? (
      <span key={index} className="text-link">
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}

/**
 * How X shows a post in its feed: the name, then the @name, on one line; the words with every link X counts
 * shortened the way X shows it (lib/x-preview.ts); X builds a link's card itself, from the page. Words past X's 280,
 * counted X's way (a link 23, Chinese, Japanese, Korean and emoji 2), are marked as not posted, since X refuses the
 * post.
 */
export function XPreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  // Cut where X's own count passes the limit, never inside a link (lib/network-words.ts `previewOf`).
  const { shown: kept, cut } = previewOf('x', item.words, item.account?.textMax);
  const header = xHeader(item.account);
  return (
    <article aria-label="X preview" className={cn('flex min-w-0 gap-3 rounded-[10px] border bg-card p-3', className)}>
      <AccountPicture network="x" avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex min-w-0 items-baseline gap-1 leading-tight">
          <span className="max-w-[65%] shrink-0 truncate font-semibold text-foreground">{header.name}</span>
          {header.handle ? <span className="min-w-0 truncate text-muted-foreground">{` ${header.handle}`}</span> : null}
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p dir="auto" className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Words parts={xParts(kept)} />
            {cut ? (
              <>
                <span className="sr-only">{' Over the X limit, not posted: '}</span>
                <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">
                  <Words parts={xParts(cut)} />
                </span>
              </>
            ) : null}
          </p>
        )}
        {extra}
      </div>
    </article>
  );
}
