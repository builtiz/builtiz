'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { AlertTriangle, Bookmark, Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { allNone, allWords, hintWords, leftOutOf, leftOutWords, marksBetween, railTileTag, type RailNetwork } from '../lib/network-rail';
import { createPointerDrag } from '../lib/pointer-drag';
import { firstFound, nothingMatches, searchHelps, searchRail, type Found } from '../lib/rail-search';
import { choiceSummary, sameIds, type ShownChoice } from '../lib/saved-choices-store';
import { shownName } from '../lib/shown-name';
import { AccountsPanel, LeftOutPanel, type PanelActions } from './network-rail-panels';
import { NetworkIcon } from './network-mark';
import { WorkspaceArt } from './workspace-art';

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
  /** A drag across the marks: these networks turned on, or off. */
  onPaint: (networks: SocialNetwork[], on: boolean) => void;
}

/** A press is a drag once the pointer moved this far (a slip over a mark's edge stays a press). */
const PAINT_THRESHOLD = 8;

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
  choices = [],
  onChoice,
  below,
  posted = false,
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
  /** Saved choices, for search to find. */
  choices?: ShownChoice[];
  onChoice?: (choice: ShownChoice) => void;
  /** Under the marks, always: accounts that need reconnecting. */
  below?: ReactNode;
  /** The post went out and cannot change: no All, None or saved choices (the marks still open each network's accounts, to add one). */
  posted?: boolean;
}) {
  const offer = posted ? { all: false, none: false } : allNone(chosen, rail);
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
  const defaultHint = hintWords(rail.length, true);

  // Search: one field for networks, accounts and saved choices, when there is enough to find (lib/rail-search.ts).
  const searchable = searchHelps(rail, choices);
  const [query, setQuery] = useState('');
  const found = searchable ? searchRail(query, rail, choices) : [];
  const [active, setActive] = useState(0);
  const at = Math.min(active, Math.max(0, found.length - 1));
  const searchField = useRef<HTMLInputElement>(null);
  const listId = useId();
  const accounts = rail.flatMap((one) => one.accounts.map((chip) => chip.account));
  const isOn = (item: Found<SocialAccount>) =>
    item.kind === 'network' ? (rail.find((one) => one.network === item.network)?.on ?? 0) > 0 : item.kind === 'account' ? !!rail.some((one) => one.accounts.some((chip) => chip.account.id === item.account.id && chip.pressed)) : sameIds(item.choice.ids, chosen);
  const pickFound = (index: number) => {
    const item = found[index];
    if (!item) return;
    setActive(index);
    if (item.kind === 'network') actions.onNetwork(item.network, false);
    else if (item.kind === 'account') {
      const chip = rail.flatMap((one) => one.accounts).find((one) => one.account.id === item.account.id);
      if (chip) actions.onAccount(chip);
    } else onChoice?.(item.choice);
  };
  const root = useRef<HTMLDivElement>(null);
  // ⌘K / Ctrl K: to the search field, or to the marks when there is no field. Not while a dialog, a sheet or a menu
  // that does not hold this rail is open, and not while the rail is not on screen: the key then goes on its way.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
      const here = root.current;
      if (!here || here.getClientRects().length === 0) return;
      const over = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [role="menu"]');
      if ([...over].some((layer) => !layer.contains(here))) return;
      event.preventDefault();
      if (searchField.current) {
        searchField.current.focus();
        searchField.current.select();
      } else document.querySelector<HTMLElement>('[data-marks] [data-mark][tabindex="0"]')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (found.length > 0) setActive(Math.max(0, Math.min(found.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pickFound(at);
      searchField.current?.select();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (query) {
        setQuery('');
        setActive(0);
      } else document.querySelector<HTMLElement>('section[aria-label="Open draft"] [contenteditable="true"], section[aria-label="Open draft"] textarea')?.focus();
    }
  };

  // Drag across the marks to turn several on or off: the first mark decides (lib/pointer-drag.ts for the press and the click after).
  const [paint, setPaint] = useState<{ on: boolean; networks: SocialNetwork[] } | null>(null);
  const painting = useRef<{ on: boolean; networks: SocialNetwork[]; last: number } | null>(null);
  const [drag] = useState(() =>
    createPointerDrag<SocialNetwork>((state) => {
      const now = painting.current;
      if (!now || state.item === null) return;
      const marks = railRef.current;
      const index = marks.findIndex((one) => one.network === state.over);
      const crossed = marksBetween(marks.length, now.last, index, COLUMNS).map((i) => marks[i]!.network);
      if (index >= 0) now.last = index;
      now.networks = [...new Set([...now.networks, ...crossed])];
      setPaint({ on: now.on, networks: now.networks });
    }, PAINT_THRESHOLD),
  );
  const railRef = useRef(rail);
  railRef.current = rail;
  const onMarksDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const mark = (event.target as HTMLElement).closest<HTMLElement>('[data-mark]');
    const network = mark?.dataset.network as SocialNetwork | undefined;
    const start = railRef.current.findIndex((one) => one.network === network);
    if (!network || start < 0) return;
    painting.current = { on: railRef.current[start]!.on === 0, networks: [network], last: start };
    drag.press(network, event.clientX, event.clientY);
    const placeAt = (x: number, y: number) => {
      const under = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-marks] [data-mark-tile]');
      return under?.dataset.network ?? null;
    };
    const move = (moved: PointerEvent) => {
      if (!(moved.buttons & 1)) return up();
      const place = placeAt(moved.clientX, moved.clientY);
      // A drag begins on reaching another mark: a slip within the pressed one stays a press.
      if (!drag.dragging() && (place === null || place === network)) return;
      drag.move(moved.clientX, moved.clientY, place);
    };
    const key = (pressed: globalThis.KeyboardEvent) => {
      if (pressed.key !== 'Escape' || !drag.dragging()) return;
      pressed.preventDefault();
      drag.cancel();
      painting.current = null;
      setPaint(null);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key, true);
      const dropped = drag.release();
      const done = painting.current;
      painting.current = null;
      setPaint(null);
      if (dropped && done) {
        actions.onPaint(done.networks, done.on);
        setCurrent(rail[done.last]?.network ?? null);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key, true);
  };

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
    <div ref={root} className="flex min-h-0 flex-col">
      <div className="flex flex-none flex-col px-4 pt-2.5">
        <p className="sr-only">{posted ? 'Posted to' : 'Posting to'}</p>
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
              className={`inline-flex items-center gap-1 rounded-sm py-1 font-medium whitespace-nowrap hover:[&>span]:underline pointer-coarse:min-h-11 ${fixable ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}
            >
              <AlertTriangle aria-hidden="true" className="size-3.5" />
              <span className="tabular-nums">{lo.words}</span>
              <ChevronDown aria-hidden="true" className={`size-3 transition-transform duration-150 ${loOpen ? 'rotate-180' : ''}`} />
            </button>
          ) : null}
          <span className="ml-auto flex flex-none items-center gap-3">
            {offer.all ? (
              <Button variant="link" size="sm" className="h-7 px-0 text-xs pointer-coarse:h-11" data-rail-all onClick={actions.onAll}>
                {allWords(rail)}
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
      {searchable ? (
        <label className="mx-4 mt-1.5 flex h-9 flex-none items-center gap-2 rounded-lg outline-within border border-input-edge bg-card px-2.5 text-muted-foreground pointer-coarse:h-11">
          <Search aria-hidden="true" className="size-4 flex-none" />
          <input
            ref={searchField}
            type="text"
            role="combobox"
            aria-expanded={found.length > 0}
            aria-autocomplete="list"
            aria-controls={found.length > 0 ? listId : undefined}
            aria-activedescendant={found.length > 0 ? `${listId}-${at}` : undefined}
            aria-label="Find a network, an account or a saved choice"
            autoComplete="off"
            spellCheck={false}
            placeholder="Find a network or an account"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(firstFound(searchRail(event.target.value, rail, choices), event.target.value));
            }}
            onKeyDown={onSearchKey}
            className="min-w-0 flex-1 bg-transparent text-foreground focus:outline-hidden placeholder:text-muted-foreground"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear"
              title="Clear"
              onClick={() => {
                setQuery('');
                searchField.current?.focus();
              }}
              className="flex size-6 flex-none items-center justify-center rounded-md text-ink-secondary hover:bg-secondary pointer-coarse:size-11"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : (
            <kbd className="flex-none text-xs text-muted-foreground pointer-coarse:hidden">{typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
          )}
        </label>
      ) : null}
      {/* What search found, told to screen readers once typing changes it. */}
      {searchable ? (
        <p role="status" className="sr-only">
          {!query ? '' : found.length === 0 ? nothingMatches(query) : found.length === 1 ? '1 result' : `${found.length} results`}
        </p>
      ) : null}
      {saved && !query ? <div className="flex-none px-4 pt-2">{saved}</div> : null}
      <div className="mt-2 flex min-h-0 flex-col border-t">
        {query ? (
          <div className="px-2 py-2">
            {found.length === 0 ? (
              <p className="px-3 py-6 text-center text-muted-foreground">{nothingMatches(query)}</p>
            ) : (
              <div role="listbox" id={listId} aria-label="Results" aria-multiselectable="true">
                {found.map((item, index) => (
                  <FoundRow key={`${item.kind}-${item.kind === 'network' ? item.network : item.kind === 'account' ? item.account.id : item.choice.id}`} id={`${listId}-${index}`} item={item} active={index === at} on={isOn(item)} rail={rail} accounts={accounts} onPoint={() => setActive(index)} onPress={() => pickFound(index)} />
                ))}
              </div>
            )}
          </div>
        ) : (
        <>
        <div className="px-2 py-2">
          <div role="group" aria-label="Networks" data-marks onKeyDown={onGridKey} onPointerDown={onMarksDown} onPointerLeave={() => setHint(null)} className={`grid grid-cols-5 gap-2 px-0.5 pt-1.5 select-none ${paint ? 'cursor-default' : ''}`}>
            {rail.map((one) => (
              <Mark
                key={one.network}
                one={one}
                painted={paint && paint.networks.includes(one.network) ? paint.on : undefined}
                tabStop={one.network === cur}
                open={openNet?.network === one.network}
                onPress={(range) => {
                  // The click a browser sends after a drag is not a press.
                  if (drag.swallowClick()) return;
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
            <p className="flex min-h-5 items-end px-2 pt-1 text-xs text-muted-foreground">
              <span className={`wrap-anywhere ${hint ? 'text-ink-secondary' : ''}`}>{hint ?? defaultHint}</span>
            </p>
          ) : null}
          {below}
          {on > 0 && !posted ? (
            <div className="mt-3 space-y-1 border-t px-1 pt-3">
              <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Selected accounts</h3>
              {rail.filter((one) => one.on > 0).map((one) => {
                const accounts = one.accounts.filter((chip) => chip.pressed);
                return (
                  <button
                    key={one.network}
                    type="button"
                    aria-expanded={openNet?.network === one.network}
                    aria-controls={openNet?.network === one.network ? dockId : undefined}
                    onClick={() => onDock(openNet?.network === one.network ? null : { kind: 'network', network: one.network })}
                    className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left hover:bg-muted"
                  >
                    <NetworkIcon network={one.network} className="size-5 flex-none" />
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-anywhere font-medium">{RULES[one.network].name}</span>
                      <span className="block wrap-anywhere text-xs text-ink-secondary">
                        {accounts.slice(0, 2).map((chip) => shownName(chip.account)).join(', ')}
                        {accounts.length > 2 ? ` +${accounts.length - 2} more` : ''}
                      </span>
                      <span className="block text-xs text-muted-foreground">{one.own ? 'Own words' : 'Shared words'}</span>
                    </span>
                    <ChevronDown aria-hidden="true" className={`size-4 flex-none text-muted-foreground ${openNet?.network === one.network ? 'rotate-180' : ''}`} />
                  </button>
                );
              })}
            </div>
          ) : null}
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
        </>
        )}
      </div>
    </div>
  );
}

/** One row of what search found: a network, an account or a saved choice, ticked when it is on this post. */
function FoundRow({
  id,
  item,
  active,
  on,
  rail,
  accounts,
  onPoint,
  onPress,
}: {
  id: string;
  item: Found<SocialAccount>;
  active: boolean;
  on: boolean;
  rail: RailNetwork<SocialAccount>[];
  accounts: SocialAccount[];
  onPoint: () => void;
  onPress: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  let lead: ReactNode;
  let name: string;
  let line: string;
  const privateChat = item.kind === 'account' && item.account.network === 'telegram' && !item.account.handle;
  if (item.kind === 'network') {
    const one = rail.find((entry) => entry.network === item.network)!;
    lead = <NetworkIcon network={item.network} className="size-5" />;
    name = RULES[item.network].name;
    line = `Network · ${one.on > 0 ? `${one.on} of ${one.total} on` : one.total === 1 ? '1 account' : `${one.total} accounts`}`;
  } else if (item.kind === 'account') {
    lead = <NetworkIcon network={item.account.network} className="size-5" />;
    name = shownName(item.account);
    line = RULES[item.account.network].name;
  } else {
    lead = <Bookmark aria-hidden="true" className="size-4 text-ink-secondary" />;
    name = item.choice.name;
    line = `Account group · ${choiceSummary(item.choice.ids, accounts)}`;
  }
  return (
    // The keyboard stays in the field (aria-activedescendant); a press uses the row.
    <div
      ref={row}
      id={id}
      role="option"
      aria-selected={on}
      onPointerMove={onPoint}
      onClick={onPress}
      className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 ${privateChat ? 'min-h-9 py-1 pointer-coarse:min-h-12' : 'h-9 pointer-coarse:h-12'} ${active ? 'bg-secondary' : ''}`}
    >
      <span className="flex size-5 flex-none items-center justify-center">{lead}</span>
      <span className={`min-w-0 ${privateChat ? '[overflow-wrap:anywhere]' : 'truncate'} ${on ? 'font-medium text-foreground' : 'text-ink-secondary'}`}>{name}</span>
      <span className="truncate text-xs text-muted-foreground">{line}</span>
      <span className="ml-auto flex size-4 flex-none items-center justify-center text-foreground">{on ? <Check aria-hidden="true" className="size-4" /> : null}</span>
    </div>
  );
}

/**
 * One network: the mark is the switch. On: a white raised tile, its mark in full colour and an ink tick. Off: the mark alone. A problem the
 * person can fix: a red "!" and the few words under the name. The "1/2" count, on a network with several accounts,
 * opens its accounts.
 */
function Mark({
  one,
  painted,
  tabStop,
  open,
  onPress,
  onCount,
  onHint,
}: {
  one: RailNetwork<SocialAccount>;
  /** While a drag crosses it: the state it will take. */
  painted?: boolean | undefined;
  tabStop: boolean;
  open: boolean;
  onPress: (range: boolean) => void;
  onCount: () => void;
  onHint: (hint: string | null) => void;
}) {
  const name = RULES[one.network].name;
  /** On a network that takes one account per post (X), the one account it posts as: the badge offers a change, not a choice of several. */
  const single = RULES[one.network].onePerPost && one.on === 1 ? shownName(one.accounts.find((chip) => chip.pressed)!.account) : null;
  const selectedCount = `${one.on}/${one.total}`;
  const on = painted ?? one.on > 0;
  const red = on && painted === undefined && !!one.problem;
  const tag = railTileTag(one);
  const hint = `${name} · ${one.state}`;
  // While the pointer or the keyboard is on this mark, its hint follows its state: a press that turns it on no
  // longer leaves "TikTok · Off" under the marks (seen on the first live TikTok post, 15 Dec).
  // Pointer and keyboard are kept apart: the pointer leaving must not stop the hint of a mark the keyboard is on.
  const hinting = useRef({ pointer: false, focus: false });
  useEffect(() => {
    if (hinting.current.pointer || hinting.current.focus) onHint(hint);
  }, [hint, onHint]);
  const showHint = (by: 'pointer' | 'focus', on_: boolean) => {
    hinting.current[by] = on_;
    onHint(on_ ? hint : null);
  };
  // The networks' own marks are often blue (Bluesky, LinkedIn), so being chosen is said in ink and paper, not in
  // more blue: a chosen network is a white raised tile with its mark in full colour and an ink tick; one that is
  // not chosen sits flat, its mark grey. A drag shows the state it will take with a dashed edge.
  const tile = painted !== undefined
    ? `outline-1 outline-dashed outline-ink-secondary ${on ? 'bg-card' : 'bg-transparent'}`
    : on
      ? `bg-card shadow-[0_1px_2px_rgb(27_29_34/0.06)] ring-1 ${red ? 'ring-not-posted-foreground' : 'ring-input-edge'} hover:ring-ink-secondary`
      : 'hover:bg-accent';
  return (
    <div
      data-mark-tile
      data-network={one.network}
      data-on={on || undefined}
      className={`group/mark relative min-w-0 rounded-[10px] transition-[background-color,box-shadow] duration-150 ${tile}`}
      onPointerEnter={() => showHint('pointer', true)}
      onPointerLeave={() => {
        hinting.current.pointer = false;
      }}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={one.checked === 'mixed' ? 'mixed' : one.checked === 'true'}
        tabIndex={tabStop ? 0 : -1}
        data-mark
        data-network={one.network}
        data-network-mark
        onFocus={() => showHint('focus', true)}
        onBlur={() => showHint('focus', false)}
        onClick={(event) => onPress(event.shiftKey)}
        className={`flex h-[66px] w-full flex-col items-center justify-center rounded-[10px] px-0.5 ${tag && on ? 'gap-1' : 'gap-1.5'}`}
      >
        <span className="relative flex">
          <NetworkIcon
            network={one.network}
            className={`${tag && on ? 'size-6' : 'size-7'} transition-[filter,opacity] duration-150 ${on ? '' : 'opacity-60 grayscale group-hover/mark:opacity-90 group-hover/mark:grayscale-0'}`}
          />
          {on ? (
            <span
              aria-hidden="true"
              className={`absolute -right-1.5 -bottom-1 flex size-3.5 items-center justify-center rounded-full text-xs leading-none font-bold text-card ring-2 ring-card ${red ? 'bg-not-posted-foreground' : 'bg-foreground'}`}
            >
              {red ? '!' : <Check className="size-2.5" strokeWidth={3} />}
            </span>
          ) : null}
        </span>
        <span aria-hidden="true" className="flex w-full flex-col items-center">
          {/* Tight, with little padding: "Mastodon" in medium weight is 57 px, and a tile at 1280 px wide is 61. */}
          <span className={`w-full truncate text-center text-xs leading-4 tracking-tight ${on ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{name}</span>
          {/* What to fix, in rose, under the name: "12 over", "No words", "Reconnect". */}
          {tag && on ? <span className={`w-full truncate text-center text-xs leading-4 font-medium ${red ? 'text-not-posted-foreground' : 'text-muted-foreground'}`}>{tag}</span> : null}
        </span>
        <span className="sr-only">{`${name}, ${one.state}. Enter opens its accounts.`}</span>
      </button>
      {one.total > 1 ? (
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={open}
          aria-label={single ? `${name}: ${selectedCount} selected. Posting as ${single}. Change account` : `${name}: ${selectedCount} accounts selected. Choose accounts`}
          onClick={onCount}
          onPointerEnter={() => onHint(single ? `${name} takes one account per post. Press to change the account.` : `${name} · ${one.on} of ${one.total} accounts are on. Press to choose accounts.`)}
          // In the tile's corner, clear of the mark: 24 px with a mouse; on touch 32 px, reaching out no further than
          // the 8 px gap, so a tap on the mark itself still turns the network on or off and never lands on the next.
          className="absolute -top-1.5 -right-1.5 z-10 flex h-6 min-w-7 items-center justify-center pointer-coarse:after:absolute pointer-coarse:after:-top-0.5 pointer-coarse:after:-right-0.5 pointer-coarse:after:size-8 pointer-coarse:after:content-['']"
        >
          <i
            className={`block h-4 min-w-6 rounded-full px-1 text-center text-xs leading-4 font-semibold not-italic shadow-[0_0_0_2px_var(--rail)] ${open ? 'bg-foreground text-card' : `bg-card ring-1 ring-input-edge hover:bg-foreground hover:text-card hover:ring-foreground ${on ? 'text-foreground' : 'text-muted-foreground'}`}`}
          >
            {selectedCount}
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
export function RailFirstUse({ connect, example }: { connect: ReactNode; example?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 pt-3.5 pb-4">
      {example ? null : <WorkspaceArt name="publish" className="h-20 w-full my-3" />}
      <p className="text-xs text-muted-foreground">Posting to</p>
      <h2 className="text-lead font-semibold tracking-[-0.01em]">No social account yet</h2>
      <p className="text-ink-secondary">Write first. Choose where it goes when you’re ready.</p>
      {connect ? <div className="mt-2">{connect}</div> : null}
      {example ? <div data-composer-preview tabIndex={-1} className="mt-3">{example}</div> : null}
    </div>
  );
}
