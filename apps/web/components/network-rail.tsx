'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { AlertTriangle, Check, ChevronDown } from 'lucide-react';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { allNone, allWords, hintWords, leftOutOf, leftOutWords, type RailNetwork } from '../lib/network-rail';
import { AccountsPanel, LeftOutPanel, type PanelActions } from './network-rail-panels';
import { NetworkIcon } from './network-mark';

/** What is open under the marks: one network's accounts, the left-out list, or nothing. One at a time. */
export type Dock = { kind: 'network'; network: SocialNetwork } | { kind: 'left-out' } | null;

/** The marks grid: 5 to a row. */
const COLUMNS = 5;

export interface RailActions extends PanelActions {
  /** A press on a network's mark; `range` with Shift: every network since the last one pressed. */
  onNetwork: (network: SocialNetwork, range: boolean) => void;
  onAll: () => void;
  onNone: () => void;
  onPostWithout: () => void;
}

/**
 * "Posting to", beside the words: the count of what will post (always two lines, so nothing under it moves), All and
 * None, one mark per connected network as a switch with the "on/total" count that opens its accounts, a dimmed or red
 * reason under a mark, and under the marks one panel at a time: a network's accounts, or what is left out with its
 * fixes. What each shows is plain code (lib/network-rail.ts).
 */
export function NetworkRail({
  rail,
  chosen,
  count,
  dock,
  onDock,
  actions,
  saved,
  saveAction,
  below,
}: {
  rail: RailNetwork<SocialAccount>[];
  /** The chosen account ids. */
  chosen: readonly string[];
  count: { line: string; leftOut: number };
  dock: Dock;
  onDock: (dock: Dock) => void;
  actions: RailActions;
  /** Stage B: the "Saved choices" chips go here, under the count. */
  saved?: ReactNode;
  /** Stage B: "Save this choice" goes here, beside All and None. */
  saveAction?: ReactNode;
  /** Under the marks, always: accounts that need reconnecting. */
  below?: ReactNode;
}) {
  const offer = allNone(chosen, rail);
  const left = leftOutOf(rail);
  const on = rail.filter((one) => one.on > 0).length;
  const loOpen = dock?.kind === 'left-out' && left.length > 0;
  const openNet = dock?.kind === 'network' ? rail.find((one) => one.network === dock.network) : undefined;
  const lo = leftOutWords(count.leftOut, loOpen);
  // Every reason a network is left out today is one the person can fix: said in red.
  const fixable = left.length > 0;
  const dockId = useId();
  /** The mark that holds the keyboard's one stop in the grid. */
  const [current, setCurrent] = useState<SocialNetwork | null>(null);
  const cur = rail.some((one) => one.network === current) ? current : (rail[0]?.network ?? null);
  /** The network under the pointer or the keyboard, named with its state in the line under the marks. */
  const [hint, setHint] = useState<string | null>(null);
  const defaultHint = hintWords(rail.length, on);

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const network = target.dataset.network as SocialNetwork | undefined;
    if (!network || target.dataset.mark === undefined) return;
    const index = rail.findIndex((one) => one.network === network);
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      onDock(dock?.kind === 'network' && dock.network === network ? null : { kind: 'network', network });
      return;
    }
    if ((event.key === ' ' || event.key === 'Enter') && event.shiftKey) {
      event.preventDefault();
      actions.onNetwork(network, true);
      return;
    }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[event.key];
    let next: number | null = step === undefined ? null : index + step;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = rail.length - 1;
    if (next === null) return;
    event.preventDefault();
    const to = rail[next];
    if (!to) return;
    setCurrent(to.network);
    target.closest('[data-marks]')?.querySelector<HTMLElement>(`[data-mark][data-network="${to.network}"]`)?.focus();
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-none flex-col px-4 pt-2.5">
        <p className="sr-only">Posting to</p>
        <p className="text-lead font-semibold tracking-[-0.01em]" data-count-line>
          {count.line}
        </p>
        <div className="flex h-7 items-center gap-3 text-xs">
          {count.leftOut > 0 ? (
            <button
              type="button"
              aria-expanded={loOpen}
              aria-controls={loOpen ? dockId : undefined}
              aria-label={lo.label}
              data-left-out
              onClick={() => onDock(loOpen ? null : { kind: 'left-out' })}
              className={`inline-flex items-center gap-1 rounded-sm py-1 font-medium whitespace-nowrap outline-none hover:[&>span]:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${fixable ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}
            >
              <AlertTriangle aria-hidden="true" className="size-3.5" />
              <span className="tabular-nums">{lo.words}</span>
              <ChevronDown aria-hidden="true" className={`size-3 transition-transform duration-150 ${loOpen ? 'rotate-180' : ''}`} />
            </button>
          ) : null}
          <span className="ml-auto flex flex-none items-center gap-3">
            {saveAction}
            {offer.all ? (
              <Button variant="link" size="sm" className="h-7 px-0 text-xs pointer-coarse:h-11" data-rail-all onClick={actions.onAll}>
                {allWords(rail.length)}
              </Button>
            ) : null}
            {offer.none ? (
              <Button variant="link" size="sm" className="h-7 px-0 text-xs pointer-coarse:h-11" data-rail-none onClick={actions.onNone}>
                None
              </Button>
            ) : null}
          </span>
        </div>
      </div>
      {saved ? <div className="flex-none px-4 pt-1">{saved}</div> : null}
      <div className="mt-2 flex min-h-0 flex-col border-t">
        <div className="px-2 py-2">
          <div role="group" aria-label="Networks" data-marks onKeyDown={onGridKey} onPointerLeave={() => setHint(null)} className="grid grid-cols-5 gap-0.5 select-none">
            {rail.map((one) => (
              <Mark
                key={one.network}
                one={one}
                tabStop={one.network === cur}
                open={openNet?.network === one.network}
                onPress={(range) => {
                  setCurrent(one.network);
                  actions.onNetwork(one.network, range);
                }}
                onCount={() => onDock(openNet?.network === one.network ? null : { kind: 'network', network: one.network })}
                onHint={setHint}
              />
            ))}
          </div>
          {/* The network under the pointer or the keyboard, with its state; a tooltip here would cover the next mark. */}
          {hint || defaultHint ? (
            <p className="flex h-5 items-end px-2 text-xs text-muted-foreground">
              <span className={`truncate ${hint ? 'text-ink-secondary' : on === 0 ? 'font-semibold text-ink-secondary' : ''}`}>{hint ?? defaultHint}</span>
            </p>
          ) : null}
          {below}
        </div>
        {loOpen || openNet ? (
          <div id={dockId} className="border-t bg-card">
            {loOpen ? (
              <LeftOutPanel left={left} chosenNetworks={on} onClose={() => onDock(null)} onPostWithout={actions.onPostWithout} onFix={actions.onFix} />
            ) : openNet ? (
              <AccountsPanel one={openNet} networks={rail.length} chosenNetworks={on} onClose={() => onDock(null)} actions={actions} />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * One network: the mark is the switch. On: a blue ring, a tick and a tinted tile. Off: the mark alone. A problem the
 * person can fix: a red "!" and the few words under the name. The "1/2" count, on a network with several accounts,
 * opens its accounts.
 */
function Mark({
  one,
  tabStop,
  open,
  onPress,
  onCount,
  onHint,
}: {
  one: RailNetwork<SocialAccount>;
  tabStop: boolean;
  open: boolean;
  onPress: (range: boolean) => void;
  onCount: () => void;
  onHint: (hint: string | null) => void;
}) {
  const name = RULES[one.network].name;
  const on = one.on > 0;
  const red = on && !!one.problem;
  const hint = `${name} · ${one.state}`;
  return (
    <div
      className={`relative min-w-0 rounded-[10px] transition-colors duration-150 ${on ? 'bg-primary/10 hover:ring-1 hover:ring-primary' : 'hover:bg-secondary'}`}
      onPointerEnter={() => onHint(hint)}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={one.checked === 'mixed' ? 'mixed' : one.checked === 'true'}
        tabIndex={tabStop ? 0 : -1}
        data-mark
        data-network={one.network}
        data-network-mark
        onFocus={() => onHint(hint)}
        onBlur={() => onHint(null)}
        onClick={(event) => onPress(event.shiftKey)}
        className="flex h-[62px] w-full flex-col items-center gap-[5px] rounded-[10px] px-px pt-[7px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={`relative flex rounded-[7px] ${on ? 'ring-2 ring-primary ring-offset-2 ring-offset-[color-mix(in_srgb,var(--primary)_10%,var(--card))]' : ''}`}>
          <NetworkIcon network={one.network} className="size-6" />
          {on ? (
            <span
              aria-hidden="true"
              className={`absolute -right-1.5 -bottom-1 flex size-3 items-center justify-center rounded-full text-[10px] leading-none font-bold text-primary-foreground ring-[1.5px] ring-card ${red ? 'bg-not-posted-foreground' : 'bg-primary'}`}
            >
              {red ? '!' : <Check className="size-2" strokeWidth={3} />}
            </span>
          ) : null}
        </span>
        <span aria-hidden="true" className={`w-full truncate text-center text-xs leading-[13px] ${on ? 'font-medium text-foreground' : 'text-ink-secondary'}`}>
          {name}
        </span>
        {one.tag && on ? (
          <span aria-hidden="true" className={`w-full truncate text-center text-[11px] leading-[13px] font-medium tabular-nums ${red ? 'text-not-posted-foreground' : 'text-muted-foreground'}`}>
            {one.tag}
          </span>
        ) : null}
        <span className="sr-only">{`${name}, ${one.state}. Enter opens its accounts.`}</span>
      </button>
      {one.total > 1 ? (
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={open}
          aria-label={`${name}: ${one.on} of ${one.total} accounts are on. Choose accounts`}
          onClick={onCount}
          onPointerEnter={() => onHint(`${name} · ${one.on} of ${one.total} accounts are on. Press to choose accounts.`)}
          className="absolute top-0 right-0 z-10 flex h-6 min-w-[26px] items-start justify-end rounded-lg pt-px pr-px outline-none pointer-coarse:size-8"
        >
          <i
            className={`block h-4 rounded-lg border px-1 text-[10px] leading-[14px] font-semibold not-italic tabular-nums ${open ? 'border-foreground bg-foreground text-card' : 'border-input-edge bg-card text-ink-secondary hover:border-foreground hover:text-foreground'}`}
          >
            {`${one.on}/${one.total}`}
          </i>
        </button>
      ) : null}
    </div>
  );
}

/** While the social accounts load, or when they did not: the rail keeps its shape and says so. */
export function RailWaiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (failed) {
    return (
      <div className="flex flex-col gap-2 px-4 pt-3.5 pb-4" role="alert">
        <p className="text-xs text-muted-foreground">Posting to</p>
        <p className="text-lead font-semibold tracking-[-0.01em]">Social accounts did not load</p>
        <p className="text-ink-secondary">Builtiz couldn't load your social accounts. Your words are saved. Nothing was changed.</p>
        <div>
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col" aria-busy="true">
      <div className="px-4 pt-3.5">
        <p className="text-xs text-muted-foreground">Posting to</p>
        <p className="text-lead font-semibold tracking-[-0.01em]" role="status">
          Loading your social accounts…
        </p>
      </div>
      <div className="mt-3 flex flex-col gap-1 border-t px-4 py-3" aria-hidden="true">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-9 items-center gap-2.5">
            <Skeleton className="size-5" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** No social account yet: one step, and the words are free to write meanwhile. */
export function RailFirstUse({ connect }: { connect: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 pt-3.5 pb-4">
      <p className="text-xs text-muted-foreground">Posting to</p>
      <h2 className="text-lead font-semibold tracking-[-0.01em]">No social account yet</h2>
      <p className="text-ink-secondary">Connect one so Builtiz can post there. You can write first.</p>
      {connect ? <div className="mt-2">{connect}</div> : null}
    </div>
  );
}
