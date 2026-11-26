'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fixesFor, fixWords, leftOutHeading, type Fix, type RailNetwork } from '../lib/network-rail';
import { chipPostWords, type ChipState } from '../lib/post-targets';
import { shownName } from '../lib/shown-name';
import { AccountPicture } from './account-picture';
import { NetworkIcon } from './network-mark';

const number = (value: number) => value.toLocaleString('en-US');

/** One account of a network: a toggle with its picture and @name. A pressed one holding a post comes off with Undo. */
export function AccountChip({ chip, onPress }: { chip: ChipState<SocialAccount>; onPress: (chip: ChipState<SocialAccount>) => void }) {
  const { account, pressed, locked, postState } = chip;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={pressed}
      data-account-chip
      onClick={() => onPress(chip)}
      className="h-9 max-w-full min-w-0 gap-2 rounded-lg border border-transparent px-2 font-normal pointer-coarse:h-11 hover:border-input-edge aria-pressed:bg-primary/10 aria-pressed:font-semibold aria-pressed:text-foreground aria-[pressed=false]:text-ink-secondary"
    >
      <span className="relative flex">
        <AccountPicture network={account.network} avatarUrl={account.avatarUrl} size="avatar" />
        {pressed ? (
          <span aria-hidden="true" className="absolute -right-1 -bottom-1 flex size-3 items-center justify-center rounded-full bg-primary text-primary-foreground ring-[1.5px] ring-card">
            <Check className="size-2" strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="sr-only">{`${RULES[account.network].name}, `}</span>
      <span className="truncate">{shownName(account)}</span>
      {account.state === 'needs_reconnecting' ? <span className="text-xs font-normal text-not-posted-foreground">needs reconnecting</span> : null}
      {locked && postState ? <span className="sr-only">{`, ${chipPostWords(postState)}`}</span> : null}
    </Button>
  );
}

export interface PanelActions {
  onAccount: (chip: ChipState<SocialAccount>) => void;
  onOnly: (network: SocialNetwork) => void;
  onFix: (fix: Fix, network: SocialNetwork) => void;
  onSeePreview: (network: SocialNetwork) => void;
}

/** Under the marks: one network's accounts, what it posts, and its one action. Never over the marks. */
export function AccountsPanel({
  one,
  networks,
  chosenNetworks,
  onClose,
  actions,
}: {
  one: RailNetwork<SocialAccount>;
  /** How many networks are connected. */
  networks: number;
  /** How many networks are on. */
  chosenNetworks: number;
  onClose: () => void;
  actions: PanelActions;
}) {
  const name = RULES[one.network].name;
  const isOn = one.on > 0;
  const problem = one.problem;
  const left = number(one.left);
  return (
    <div className="flex flex-col gap-2 px-4 pt-2 pb-3" role="group" aria-label={`${name} accounts`}>
      <div className="flex items-center gap-2.5">
        <NetworkIcon network={one.network} className="size-5" />
        <span className="truncate font-semibold">{name}</span>
        <span className="flex-none text-xs text-muted-foreground tabular-nums">{isOn ? `${one.on} of ${one.total}` : 'Off'}</span>
        <span className="ml-auto flex flex-none items-center gap-1">
          {networks > 1 && !(isOn && chosenNetworks === 1) ? (
            <Button variant="link" size="sm" className="h-7 px-1 text-xs pointer-coarse:h-11" onClick={() => actions.onOnly(one.network)}>
              {`Only ${name}`}
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" className="size-7 pointer-coarse:size-11" aria-label={`Close ${name}`} title={`Close ${name}`} onClick={onClose}>
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </span>
      </div>
      <div role="group" aria-label="Post to" className="-mx-0.5 flex flex-wrap gap-1">
        {one.accounts.map((chip) => (
          <AccountChip key={chip.account.id} chip={chip} onPress={actions.onAccount} />
        ))}
      </div>
      <div className="text-xs">
        {!isOn ? (
          <p className="text-muted-foreground">{`This post will not go to ${name}. Choose an account to add it.`}</p>
        ) : problem?.leftOut ? (
          <>
            <p className="text-not-posted-foreground">{problem.sentence}</p>
            <FixButtons one={one} chosenNetworks={chosenNetworks} onFix={actions.onFix} />
          </>
        ) : one.own ? (
          <p className="text-ink-secondary">
            {`${name} has its own words, with ${left} left. `}
            <QuietLink onClick={() => actions.onFix('edit', one.network)}>Edit them</QuietLink>
            {' · '}
            <QuietLink onClick={() => actions.onFix('shared', one.network)}>Use the shared words again</QuietLink>
          </p>
        ) : networks < 2 || chosenNetworks < 2 ? (
          <p className="text-muted-foreground">{`${left} left on ${name}.`}</p>
        ) : (
          <p className="text-muted-foreground">
            {`${name} posts the shared words, with ${left} left. `}
            <QuietLink onClick={() => actions.onFix('write', one.network)}>{fixWords('write', one.network)}</QuietLink>
          </p>
        )}
      </div>
      {/* What Schedule spends there, in view on a phone too, not only in a hover hint. */}
      {isOn && one.uses ? <p className="text-xs text-ink-secondary">{one.uses}</p> : null}
      {isOn ? (
        <p className="text-xs">
          <QuietLink onClick={() => actions.onSeePreview(one.network)}>{`See how it looks on ${name}`}</QuietLink>
        </p>
      ) : null}
    </div>
  );
}

/** A link-styled button in a line of text. */
export function QuietLink({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      data-slot="quiet-link"
      onClick={onClick}
      className="rounded-sm font-medium text-primary underline decoration-primary/45 underline-offset-2 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      {children}
    </button>
  );
}

function FixButtons({ one, chosenNetworks, onFix }: { one: RailNetwork<SocialAccount>; chosenNetworks: number; onFix: PanelActions['onFix'] }) {
  const fixes = fixesFor(one, chosenNetworks);
  if (fixes.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {fixes.map((fix) => (
        <Button key={fix} variant="secondary" size="sm" className="h-7 pointer-coarse:h-11" onClick={() => onFix(fix, one.network)}>
          {fixWords(fix, one.network)}
        </Button>
      ))}
    </div>
  );
}

/** What is left out, and why: the one place that says it, with the fixes. It opens under the marks from "K left out". */
export function LeftOutPanel({
  left,
  chosenNetworks,
  onClose,
  onPostWithout,
  onFix,
}: {
  left: RailNetwork<SocialAccount>[];
  chosenNetworks: number;
  onClose: () => void;
  onPostWithout: () => void;
  onFix: PanelActions['onFix'];
}) {
  if (left.length === 0) return <p className="px-4 py-3 text-xs text-muted-foreground">Nothing is left out now.</p>;
  const words = leftOutHeading(left.reduce((sum, one) => sum + (one.problem?.accounts.length ?? 0), 0));
  return (
    <div className="flex flex-col px-4 pt-2 pb-3" role="group" aria-label={words.title}>
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{words.title}</h3>
        <Button variant="ghost" size="icon" className="ml-auto size-7 pointer-coarse:size-11" aria-label="Close" title="Close" data-left-out-close onClick={onClose}>
          <X aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{words.line}</p>
      <div className="mt-2">
        <Button variant="secondary" size="sm" className="h-7 pointer-coarse:h-11" onClick={onPostWithout}>
          {words.button}
        </Button>
      </div>
      <ul className="mt-2">
        {left.map((one) => (
          <li key={one.network} className="flex gap-2.5 border-t py-2">
            <NetworkIcon network={one.network} className="mt-0.5 size-4" />
            <div className="min-w-0 flex-1 text-xs">
              <p className="text-not-posted-foreground">{one.problem?.sentence}</p>
              <FixButtons one={one} chosenNetworks={chosenNetworks} onFix={onFix} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
