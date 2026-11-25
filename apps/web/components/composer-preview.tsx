'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { previewOf } from '../lib/network-words';
import { markedParts } from '../lib/posted-text';
import { shownName } from '../lib/shown-name';
import { AccountPicture } from './account-picture';

export interface PreviewItem {
  key: string;
  network: PostNetwork;
  account: Pick<SocialAccount, 'handle' | 'name' | 'avatarUrl'> | null;
  /** The words this network posts (its own, else the shared words; once posted, the words that went). */
  words: string;
}

/** Words as a network shows them: links and hashtags marked, as in the editor. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {markedParts(text).map((part, index) =>
        part.mark ? (
          <span key={index} className={part.mark === 'link' ? 'text-primary underline underline-offset-2' : 'text-primary'}>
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
 * The post as each chosen network shows it, stacked, so no click is needed to see any of them: the account's name and
 * picture, then its words as that network shows them in a feed: LinkedIn's "…see more" fold after about 210
 * characters, and Bluesky's cut at 300 (words past it are marked, since Bluesky never shows them). Words only;
 * pictures and link cards come with their own slice. The rules are plain code (lib/network-words.ts `previewOf`).
 */
export function PostPreviews({ items }: { items: PreviewItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Preview" className="flex min-w-0 flex-col gap-2">
      <h2 className="text-xs font-semibold text-ink-secondary">Preview</h2>
      {items.map((item) => {
        const preview = previewOf(item.network, item.words);
        const network = RULES[item.network].name;
        return (
          // Shaped like a post in a feed: the face, the name over the network, then the words at reading size.
          <article key={item.key} aria-label={`${network} preview`} className="flex min-w-0 gap-3 rounded-xl border bg-card p-4">
            <AccountPicture network={item.network} avatarUrl={item.account?.avatarUrl} size="row" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="flex min-w-0 flex-col">
                <span className="truncate font-semibold text-foreground">{item.account ? shownName(item.account) : network}</span>
                <span className="text-xs text-muted-foreground">{network}</span>
              </p>
              <p className="text-lead leading-[1.5] whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
                <Marked text={preview.shown} />
                {preview.folded ? <span className="text-ink-secondary">…see more</span> : null}
                {preview.cut ? (
                  <>
                    <span className="sr-only">{` Over the ${network} limit, not posted: `}</span>
                    <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">{preview.cut}</span>
                  </>
                ) : null}
              </p>
            </div>
          </article>
        );
      })}
    </section>
  );
}
