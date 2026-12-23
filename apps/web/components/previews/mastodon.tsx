'use client';

import { RULES } from '@builtiz/connectors/rules';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { mastodonHeader, shownLink, shownSpacing, splitAtLimit } from '../../lib/mastodon-preview';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/**
 * How Mastodon shows a post (its web client, stable-4.5): the person's name, then their full address, as other
 * servers and the post's own page show it; a link without its `https://`, cut after 30 characters with "…"; a
 * mention of someone on another server by its `@name` only; one gap for any run of blank lines. The rules are plain
 * code in lib/mastodon-preview.ts. The server makes the link card itself, after posting (`extra`).
 */

const PARTS = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"]|#[\p{L}\p{N}_]+|(?<![\p{L}\p{N}_/])@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*(?:@[.-]*[\p{L}\p{N}_]+(?:[.-]+[\p{L}\p{N}_]+)*)?)/giu;

function Words({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(PARTS)) {
    const at = match.index ?? 0;
    if (at > from) parts.push(text.slice(from, at));
    const part = match[0];
    const link = /^https?:/i.test(part);
    const shown = link ? shownLink(part) : part.startsWith('@') ? `@${part.slice(1).split('@')[0]}` : part;
    parts.push(
      <span key={at} className={link ? 'text-link underline underline-offset-2' : 'text-link'} title={part === shown ? undefined : part}>
        {shown}
      </span>,
    );
    from = at + part.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

export function MastodonPreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  const max = item.account?.textMax ?? RULES.mastodon.text.max;
  const { shown, cut } = splitAtLimit(item.words, max);
  const header = mastodonHeader(item.account);
  return (
    <article aria-label="Mastodon preview" className={cn('flex min-w-0 gap-3 rounded-[10px] border bg-card p-3', className)}>
      <AccountPicture network="mastodon" avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-foreground">{header.name}</span>
          {header.address ? <span className="truncate text-xs text-muted-foreground">{header.address}</span> : null}
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p dir="auto" className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Words text={cut ? shown : shownSpacing(shown)} />
            {cut ? (
              <>
                <span className="sr-only">{' Over the Mastodon limit, not posted: '}</span>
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
