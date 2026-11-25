'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Check, PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { chipPostWords, lockedChipWords, type ChipState } from '../lib/post-targets';
import { say } from '../lib/toasts';
import { ownWordsMark } from '../lib/network-words';
import { shownName } from '../lib/shown-name';
import { AccountPicture } from './account-picture';

/**
 * Where the post goes, above its words: one chip per social account, each a toggle (`aria-pressed`). A chip whose
 * account already has a waiting post takes that account off at a press, with Undo; one that is posting or posted
 * says so. A network with words of its own carries a pencil mark. What the chips show is plain code
 * (lib/post-targets.ts `chipStates`); the set is kept and sent there too.
 */
export function AccountChips({
  chips,
  ownWords,
  onToggle,
  onTakeOff,
}: {
  chips: ChipState<SocialAccount>[];
  /** The networks that have words of their own in this draft. */
  ownWords: readonly string[];
  onToggle: (account: SocialAccount) => void;
  /** A pressed chip whose account has a waiting post: that post comes off. */
  onTakeOff: (account: SocialAccount) => void;
}) {
  return (
    <div role="group" aria-label="Post to" className="flex flex-wrap items-center gap-1.5">
      {chips.map(({ account, pressed, locked, postState }) => {
        const network = RULES[account.network].name;
        const own = ownWords.includes(account.network);
        const waiting = postState === 'scheduled' || postState === 'on_hold';
        return (
          <Button
            key={account.id}
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={pressed}
            data-account-chip
            onClick={() => (!locked ? onToggle(account) : waiting ? onTakeOff(account) : say(lockedChipWords(network, postState ?? '')))}
            // Pressed is a blue edge and a check, inside the chip; keyboard focus is the page's ring outside it, with a gap.
            className="h-8 max-w-full min-w-0 gap-1.5 rounded-full border-border pr-2.5 pl-1 font-semibold pointer-coarse:h-11 aria-pressed:border-primary aria-pressed:bg-card aria-pressed:text-foreground aria-[pressed=false]:text-ink-secondary"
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
            {locked && postState ? <span className="sr-only">{`, ${chipPostWords(postState)}`}</span> : null}
            {/* Always drawn, so a press never changes the chip's width or moves the chips after it. */}
            <Check aria-hidden="true" className={pressed ? 'size-3.5 text-primary' : 'invisible size-3.5'} />
          </Button>
        );
      })}
    </div>
  );
}
