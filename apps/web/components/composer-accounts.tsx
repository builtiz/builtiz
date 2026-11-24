'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Check, PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { lockedChipWords, type ChipState } from '../lib/post-targets';
import { say } from '../lib/toasts';
import { ownWordsMark } from '../lib/network-words';
import { shownName } from '../lib/shown-name';
import { AccountPicture } from './account-picture';

/**
 * Where the post goes, above its words: one chip per social account, each a toggle (`aria-pressed`), and "Clear".
 * A chip whose account already has a waiting or posted post stays pressed (its row in the pane holds its actions).
 * A network with words of its own carries a pencil mark. What the chips show is plain code (lib/post-targets.ts
 * `chipStates`); the set is kept and sent there too.
 */
export function AccountChips({
  chips,
  ownWords,
  onToggle,
  onClear,
}: {
  chips: ChipState<SocialAccount>[];
  /** The networks that have words of their own in this draft. */
  ownWords: readonly string[];
  onToggle: (account: SocialAccount) => void;
  onClear: () => void;
}) {
  const clearable = chips.some((chip) => chip.pressed && !chip.locked);
  return (
    <div role="group" aria-label="Post to" className="flex flex-wrap items-center gap-1.5">
      {chips.map(({ account, pressed, locked }) => {
        const network = RULES[account.network].name;
        const own = ownWords.includes(account.network);
        return (
          <Button
            key={account.id}
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={pressed}
            title={account.state === 'needs_reconnecting' ? `${network} · needs reconnecting` : network}
            // A chip whose account already has this post stays on: pressed, it says why and how to take it off.
            onClick={() => (locked ? say(lockedChipWords(network)) : onToggle(account))}
            className="h-8 max-w-full min-w-0 gap-1.5 rounded-full pr-2.5 pl-1 font-semibold pointer-coarse:h-11 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-2 aria-pressed:ring-primary aria-[pressed=false]:text-ink-secondary"
          >
            <AccountPicture network={account.network} avatarUrl={account.avatarUrl} size="avatar" />
            <span className="sr-only">{`${network}, `}</span>
            <span className="truncate">{shownName(account)}</span>
            {account.state === 'needs_reconnecting' ? <span className="text-xs font-normal text-needs-you-foreground">needs reconnecting</span> : null}
            {own ? (
              <span title={ownWordsMark(account.network)} className="inline-flex shrink-0 items-center">
                <PencilLine aria-hidden="true" className="size-3" />
                <span className="sr-only">{`, ${ownWordsMark(account.network)}`}</span>
              </span>
            ) : null}
            {pressed ? <Check aria-hidden="true" className="size-3.5 text-primary" /> : null}
          </Button>
        );
      })}
      {clearable ? (
        <Button type="button" variant="ghost" size="sm" className="h-8 text-ink-secondary pointer-coarse:h-11" onClick={onClear}>
          Clear
        </Button>
      ) : null}
    </div>
  );
}
