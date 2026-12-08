'use client';

import { RULES } from '@builtiz/connectors/rules';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { previewOf } from '../../lib/network-words';
import { markedParts } from '../../lib/posted-text';
import { AccountPicture } from '../account-picture';
import type { PreviewItem } from './preview-card';

/** Words as Telegram shows them: links and hashtags marked; line breaks kept by the paragraph's own white space. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {markedParts(text).map((part, index) =>
        part.mark ? (
          <span key={index} className={part.mark === 'link' ? 'text-link underline underline-offset-2' : 'text-link'}>
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/**
 * How a post looks where the person's bot posts it on Telegram. In a channel the channel is the sender: its title,
 * and its @name under it when it is public. In a group the bot is the sender (`senderName`, read at connect), with
 * the group's @name or title under it. Then the words with every line break kept and the
 * links as links. Telegram makes the preview of the first link itself, under the words (`extra`). Words past
 * Telegram's 4,096, counted as Telegram counts (an emoji is 2), are marked as not posted. No time is drawn: the
 * preview has no post time to show, and a clock read here would be wrong for a scheduled post.
 */
export function TelegramPreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  const { shown, cut } = previewOf('telegram', item.words, item.account?.textMax);
  const network = RULES.telegram.name;
  const handle = item.account?.handle ?? '';
  const place = item.account?.name?.trim() || handle || network;
  const sender = item.account?.senderName?.trim() || '';
  const name = sender || place;
  const under = handle ? `@${handle}` : sender ? place : network;
  return (
    <article aria-label={`${network} preview`} className={cn('flex min-w-0 gap-3 rounded-[10px] border bg-card p-3', className)}>
      <AccountPicture network="telegram" avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-foreground">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{under}</span>
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Marked text={shown} />
            {cut ? (
              <>
                <span className="sr-only">{` Over the ${network} limit, not posted: `}</span>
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
