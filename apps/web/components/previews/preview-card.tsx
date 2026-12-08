'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { previewOf } from '../../lib/network-words';
import { markedParts } from '../../lib/posted-text';
import { shownName } from '../../lib/shown-name';
import { AccountPicture } from '../account-picture';

/**
 * The shared preview of a post: the default for every network. A network whose feed looks different has its own
 * file beside this one (`<network>.tsx`), and `index.ts` picks it; a network's pull request edits only its own file.
 */

export interface PreviewItem {
  key: string;
  network: PostNetwork;
  account: (Pick<SocialAccount, 'handle' | 'name' | 'avatarUrl'> & { id?: string; textMax?: number | null; senderName?: string | null }) | null;
  /** The words this network posts (its own, else the shared words; once posted, the words that went). */
  words: string;
}

/** Words as a network shows them: links and hashtags marked, as in the editor. */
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
 * The post as one network shows it in a feed: the account's name and picture, then its words: LinkedIn's "…see
 * more" fold after about 210 characters, Bluesky's cut at 300 (words past it are marked, since Bluesky never shows
 * them). The rules are plain code (lib/network-words.ts `previewOf`). `extra`: stage B's link card goes here.
 */
export function PreviewCard({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  const preview = previewOf(item.network, item.words, item.account?.textMax);
  const network = RULES[item.network].name;
  return (
    <article aria-label={`${network} preview`} className={cn('flex min-w-0 gap-3 rounded-[10px] border bg-card p-3', className)}>
      <AccountPicture network={item.network} avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-foreground">{item.account ? shownName({ ...item.account, network: item.network }) : network}</span>
          <span className="text-xs text-muted-foreground">{network}</span>
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Marked text={preview.shown} />
            {preview.folded ? <span className="text-ink-secondary">…see more</span> : null}
            {preview.cut ? (
              <>
                <span className="sr-only">{` Over the ${network} limit, not posted: `}</span>
                <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">{preview.cut}</span>
              </>
            ) : null}
          </p>
        )}
        {extra}
      </div>
    </article>
  );
}

