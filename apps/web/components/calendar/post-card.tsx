'use client';

import type { PostSummary } from '@builtiz/contracts';
import { Ellipsis } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { showsStateWord } from '../../lib/calendar-dates';
import { rowActions } from '../../lib/schedule-actions';
import { timeWords } from '../../lib/schedule-times';
import { useUndoFor } from '../../lib/undo-offers';
import { PostNetwork } from '../network-mark';
import { StateBadge, STATE_DOT, STATE_FILL, STATE_WORDS } from '../post-state';
import { useCalendarActions } from './calendar-actions';
import { firstShown } from '../../lib/focus';
import { dragSource, type DragControl } from './drag';

/** How a card takes part in its day's keyboard list: one Tab stop per day, arrow keys inside. */
export interface Roving {
  itemKey: string;
  tabIndex: 0 | -1;
  onFocus: () => void;
}

/**
 * A post on the Calendar: its time (with a dot in its state's colour and its network's mark), then two lines of
 * its words. The state is said in words only when it is news (lib/calendar-dates.ts `showsStateWord`). It opens
 * the post's draft. Its "…" menu holds Open, Change time and Move to drafts, so a post moves by keyboard
 * or touch in two steps. With a mouse, a scheduled post can also be dragged.
 */
export function PostCard({ post, zone, long, isToday, drag, roving }: { post: PostSummary; zone: string; long?: boolean; isToday: boolean; drag: DragControl; roving: Roving }) {
  const actions = useCalendarActions();
  const at = Date.parse(post.publishAt);
  // Every post can be picked up: one that cannot move says why when it is let go.
  const movable = drag.enabled;
  const failed = post.state === 'failed';
  const words = post.excerpt || post.title || 'No text yet';
  const menu = rowActions(post.state);
  const name = post.title || post.excerpt || 'Untitled draft';
  const undo = useUndoFor(post.id);
  const card = useRef<HTMLAnchorElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  /** The item of the day that takes the keyboard once this card is gone: the next one, else the one before. */
  const nextItem = () => {
    const items = [...(card.current?.closest('li')?.querySelectorAll<HTMLElement>('[data-key]') ?? [])];
    const at = items.indexOf(card.current!);
    return items[at + 1] ?? items[at - 1] ?? firstShown(document.querySelectorAll<HTMLElement>('[data-calendar-title]'));
  };
  // The card is the day's stop; its "…" is one arrow to the right, and back with the left arrow.
  const toMenu = (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key !== 'ArrowRight') return;
    event.preventDefault();
    menuButton.current?.focus();
  };
  const toCard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft') return;
    event.preventDefault();
    card.current?.focus();
  };
  return (
    <div
      data-dragging={drag.dragged?.kind === 'post' && drag.dragged.post.id === post.id ? '' : undefined}
      className={`group/card relative min-w-0 rounded-lg border transition-colors duration-150 hover:bg-muted focus-within:bg-muted data-dragging:opacity-50 ${
        failed ? 'border-not-posted-foreground/30 bg-not-posted hover:bg-not-posted focus-within:bg-not-posted' : 'bg-card'
      }`}
    >
      <Link
        ref={card}
        onKeyDown={toMenu}
        aria-keyshortcuts="ArrowRight"
        href={actions.postHref(post.draftId)}
        scroll={false}
        data-key={roving.itemKey}
        data-post-id={post.id}
        data-draft-id={post.draftId}
        tabIndex={roving.tabIndex}
        onFocus={roving.onFocus}
        {...dragSource(drag, { kind: 'post', post }, movable)}
        className={`flex min-w-0 flex-col gap-1 rounded-lg p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${movable ? 'cursor-grab' : ''}`}
      >
        {/* The time line: a dot in the state's colour, the time, and at the right the network's mark, before the "…" button. */}
        <span className="flex items-center gap-1.5 pr-6 text-xs font-semibold whitespace-nowrap tabular-nums text-foreground pointer-coarse:pr-10">
          <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[post.state]}`} />
          {timeWords(at, zone)}
          <span className="ml-auto flex items-center text-ink-secondary">
            <PostNetwork network={post.network} compact />
          </span>
        </span>
        {showsStateWord(post.state, isToday) ? <StateBadge state={post.state} /> : <span className="sr-only">{`${STATE_WORDS[post.state]}. `}</span>}
        {long && post.title ? <span className="truncate font-semibold">{post.title}</span> : null}
        <span className={`[overflow-wrap:anywhere] text-ink-secondary ${long ? 'line-clamp-4' : 'line-clamp-2 text-xs'}`}>{words}</span>
        {failed ? <span className="text-xs text-not-posted-foreground">Nothing was posted.</span> : null}
        {long && post.changed && post.state === 'scheduled' ? <span className="text-xs text-needs-you-foreground">Changes not in the post yet</span> : null}
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={menuButton} onKeyDown={toCard} variant="ghost" size="icon-sm" tabIndex={-1} aria-label={`More for ${name}`} className="absolute top-0.5 right-0.5 size-6 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={actions.postHref(post.draftId)} scroll={false}>
              Open
            </Link>
          </DropdownMenuItem>
          {menu.includes('change_time') ? <DropdownMenuItem onSelect={() => actions.changeTime(post)}>Change time</DropdownMenuItem> : null}
          {undo ? <DropdownMenuItem onSelect={undo}>Undo last move</DropdownMenuItem> : null}
          {menu.includes('move_to_drafts') ? <DropdownMenuItem onSelect={() => actions.moveToDrafts(post, nextItem())}>Move to drafts</DropdownMenuItem> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * A post as a chip in a day of the month: time, network mark and first words in the state's colour, the state said
 * for screen readers. Not a Tab stop: the keyboard moves between days and opens one with Enter.
 */
export function PostChip({ post, zone, drag }: { post: PostSummary; zone: string; drag: DragControl }) {
  const actions = useCalendarActions();
  const movable = drag.enabled;
  return (
    <Link
      href={actions.postHref(post.draftId)}
      scroll={false}
      tabIndex={-1}
      data-post-id={post.id}
      data-draft-id={post.draftId}
      {...dragSource(drag, { kind: 'post', post }, movable)}
      className={`flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs outline-none transition-[filter] duration-150 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring pointer-fine:min-h-6 pointer-coarse:min-h-11 ${movable ? 'cursor-grab' : ''} ${STATE_FILL[post.state]}`}
    >
      <span className="shrink-0 font-semibold tabular-nums">{timeWords(Date.parse(post.publishAt), zone)}</span>
      <PostNetwork network={post.network} compact />
      <span className="sr-only">{`${STATE_WORDS[post.state]}. `}</span>
      <span className="truncate">{post.excerpt || post.title || 'No text yet'}</span>
    </Link>
  );
}
