'use client';

import { countText, RULES } from '@builtiz/connectors/rules';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { shownName } from '../../lib/shown-name';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/**
 * How Mastodon shows a post in its feed: the person's name, then their full address (`@name@server`); a link without
 * its `https://`, cut after 30 characters with "…"; a mention of someone on another server by its `@name` only. The
 * server's limit counts a link as 23 and a mention by its `@name`, so the words past it are found by that count,
 * not by the characters on screen. The server makes the link card itself, after posting (`extra`).
 */

const PARTS = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"]|#[\p{L}\p{N}_]+|(?<![\p{L}\p{N}_/])@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*(?:@[.-]*[\p{L}\p{N}_]+(?:[.-]+[\p{L}\p{N}_]+)*)?)/giu;

/** A link as Mastodon shows it: no scheme, and "…" after 30 characters. */
export function shownLink(link: string): string {
  const rest = link.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  return rest.length > 30 ? `${rest.slice(0, 30)}…` : rest;
}

/** The words that fit the limit and the words past it, by Mastodon's own count. */
export function splitAtLimit(words: string, max: number): { shown: string; cut: string | null } {
  if (countText('mastodon', words) <= max) return { shown: words, cut: null };
  const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(words), (part) => part.segment);
  // The longest start that fits: the count only grows as characters are added.
  let low = 0;
  let high = graphemes.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (countText('mastodon', graphemes.slice(0, middle).join('')) <= max) low = middle;
    else high = middle - 1;
  }
  return { shown: graphemes.slice(0, low).join(''), cut: graphemes.slice(low).join('') };
}

function Words({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(PARTS)) {
    const at = match.index ?? 0;
    if (at > from) parts.push(text.slice(from, at));
    const part = match[0];
    const shown = part.startsWith('http') ? shownLink(part) : part.startsWith('@') ? `@${part.slice(1).split('@')[0]}` : part;
    parts.push(
      <span key={at} className={part.startsWith('http') ? 'text-primary underline underline-offset-2' : 'text-primary'} title={part === shown ? undefined : part}>
        {shown}
      </span>,
    );
    from = at + part.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

export function MastodonPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  const max = item.account?.textMax ?? RULES.mastodon.text.max;
  const { shown, cut } = splitAtLimit(item.words, max);
  return (
    <article aria-label="Mastodon preview" className={cn('flex min-w-0 gap-3 rounded-[10px] border bg-card p-3')}>
      <AccountPicture network="mastodon" avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-foreground">{item.account ? item.account.name?.trim() || shownName(item.account) : 'Mastodon'}</span>
          <span className="truncate text-xs text-muted-foreground">{item.account?.handle ? `@${item.account.handle}` : 'Mastodon'}</span>
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Words text={shown} />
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
