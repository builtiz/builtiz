'use client';

import type { ReactNode } from 'react';
import { previewOf } from '../../lib/network-words';
import { markedParts } from '../../lib/posted-text';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/**
 * How X shows a post in its feed: the name, then the @name, on one line; the words with every link shortened the
 * way X shows it (no `https://`, cut after about 25 characters with "…"); X builds a link's card itself, from the
 * page. Words past X's 280, counted X's way (a link 23, Chinese, Japanese, Korean and emoji 2), are marked as not
 * posted, since X refuses the post.
 */
export function XPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  // Cut where X's own count passes the limit, never inside a link (lib/network-words.ts `previewOf`).
  const { shown: kept, cut } = previewOf('x', item.words, item.account?.textMax);
  const name = item.account?.name?.trim() || (item.account?.handle ? `@${item.account.handle}` : 'X');
  return (
    <article aria-label="X preview" className="flex min-w-0 gap-3 rounded-[10px] border bg-card p-3">
      <AccountPicture network="x" avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex min-w-0 items-baseline gap-1 leading-tight">
          <span className="truncate font-semibold text-foreground">{name}</span>
          {item.account?.handle ? <span className="truncate text-muted-foreground">@{item.account.handle}</span> : null}
          <span className="shrink-0 text-muted-foreground" aria-hidden="true">
            · now
          </span>
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            {markedParts(kept).map((part, index) =>
              part.mark === 'link' ? (
                <span key={index} className="text-primary" title={part.text}>
                  {shownLink(part.text)}
                </span>
              ) : part.mark ? (
                <span key={index} className="text-primary">
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
            {cut ? (
              <>
                <span className="sr-only">{' Over the X limit, not posted: '}</span>
                <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">{cut}</span>
              </>
            ) : null}
          </p>
        )}
        {extra}
      </div>
    </article>
  );
}

/** A link as X shows it in a post: without `https://` or `www.`, cut after 25 characters. */
export function shownLink(link: string): string {
  const bare = link.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  return bare.length > 25 ? `${bare.slice(0, 25)}…` : bare;
}
