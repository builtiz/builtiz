'use client';

import type { PostSummary } from '@builtiz/contracts';
import { Ellipsis, PencilLine } from 'lucide-react';
import { memo, useRef, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { activityDate, latestConfirmation } from '../../lib/activity-date';
import { canMove } from '../../lib/calendar-dates';
import { rowActions } from '../../lib/schedule-actions';
import { canChangeTime, timeWords } from '../../lib/schedule-times';
import { assignedLaterSlot, couldStillAppear, needsYou, rowNote, waitsForAnotherPost } from '../../lib/social-accounts';
import { useUndoFor } from '../../lib/undo-offers';
import { moreName, NetworkMarks } from '../network-mark';
import { NEEDS_YOU, StateBadge, STATE_DOT, STATE_FILL, STATE_WORDS, toneOf } from '../post-state';
import { scheduledByLine } from '@/lib/assistants';
import { useCalendarActions } from './calendar-actions';
import { firstShown } from '../../lib/focus';
import { dragSource, type DragControl } from './drag';
import type { PostGroup } from '../../lib/post-groups';

/** The most marks a block shows before "+N": a Month chip holds 2, a card 3 (the rest are said and on hover). */
const CHIP_MARKS = 2;
const CARD_MARKS = 3;

/** How a card takes part in its day's keyboard list: one Tab stop per day, arrow keys inside. */
export interface Roving {
  itemKey: string;
  tabIndex: 0 | -1;
  onFocus: () => void;
}

/**
 * A post on the Calendar: its time (with a dot in its state's colour and its network's mark), then two lines of
 * its words and its status in a readable badge. It opens
 * the post's draft. Its "…" menu holds Open, Change time and Move to drafts, so a post moves by keyboard
 * or touch in two steps. With a mouse, a scheduled post can also be dragged. A post on hold is amber, says what
 * it waits for, and offers Open and Move to drafts: it has no time to change until its social account is back.
 */
export function PostCard({ group, zone, long, drag, roving }: { group: PostGroup<PostSummary>; zone: string; long?: boolean; isToday: boolean; drag: DragControl; roving: Roving }) {
  const actions = useCalendarActions();
  // One block per post as people see it: its first account's row speaks for the time and the state, which the rows share.
  const post = group.rows[0]!;
  const rows = group.rows;
  const receipt = latestConfirmation(rows);
  const at = Date.parse(post.publishAt);
  // Every post can be picked up: one that cannot move says why when it is let go.
  const movable = drag.enabled;
  const deliveryUnconfirmed = couldStillAppear(post);
  const failed = post.state === 'failed' && !deliveryUnconfirmed;
  const onHold = post.state === 'on_hold' || deliveryUnconfirmed;
  // What a post that needs the person says under its words: it is news, so it is said in words.
  const now = Date.now();
  const notes = [...new Set(rows.map((row) => rowNote(row, { zone, now })).filter((note): note is string => note !== null))];
  const changedHere = rows.some((row) => row.changed && row.state === 'scheduled');
  const words = post.excerpt || post.title || 'No text yet';
  const menu = rowActions(rows.find((row) => canChangeTime(row)) ?? post);
  const name = post.title || post.excerpt || 'Untitled post';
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
      className={`group/card @container/card relative min-w-0 rounded-lg border transition-colors duration-150 select-none data-dragging:opacity-50 ${
        failed
          ? 'border-not-posted-foreground/30 bg-not-posted hover:border-not-posted-foreground/70'
          : onHold
            ? 'border-needs-you-foreground/30 bg-needs-you hover:border-needs-you-foreground/70'
            : 'bg-card hover:border-input-edge'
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
        data-post-ids={rows.map((row) => row.id).join(' ')}
        data-draft-id={post.draftId}
        tabIndex={roving.tabIndex}
        onFocus={roving.onFocus}
        {...dragSource(drag, { kind: 'post', post, group: rows }, movable)}
        className={`flex min-w-0 flex-col gap-1 rounded-lg p-2 text-left @max-[7rem]/card:px-1.5 pointer-coarse:min-h-11 ${movable && canMove(post) ? 'cursor-grab' : ''}`}
      >
        {/*
          The time line: a dot in the state's colour, the time, and at the right the network's mark, before the "…"
          button. The card's own width decides what fits (a week column at 1280 px is about 110 px wide beside the drafts tray):
          - 160 px and wider: the mark sits beside room kept for "…".
          - narrower: no room is kept, and the mark gives way while "…" shows.
          - under 112 px a long time ("12:30 PM") leaves no room for the mark at all: it takes a line of its own above
            the words instead, so it never hangs over the card's edge and the words keep the card's width.
        */}
        <span className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap text-foreground @min-[10rem]/card:pr-6 pointer-coarse:pr-10">
          <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${STATE_DOT[toneOf(post)]}`} />
          <time dateTime={post.publishAt}><span className="sr-only">Scheduled for </span>{timeWords(at, zone)}</time>
          <span className="ml-auto flex items-center gap-0.5 text-ink-secondary [&_svg]:size-3.5 @max-[7rem]/card:hidden @max-[10rem]/card:group-focus-within/card:hidden @max-[10rem]/card:group-hover/card:hidden">
            <NetworkMarks posts={rows} max={CARD_MARKS} />
          </span>
        </span>
        <span className="max-w-full [&>*]:h-auto [&>*]:max-w-full [&>*]:whitespace-normal [&>*]:[overflow-wrap:anywhere] @max-[7rem]/card:[&>*]:px-1 @max-[7rem]/card:[&>*]:tracking-tight"><StateBadge state={post.state} needsYou={needsYou(post)} deliveryUnconfirmed={deliveryUnconfirmed} /></span>
        {receipt && <span className="text-xs text-ink-secondary [overflow-wrap:anywhere]">{rows.length > 1 ? 'Latest confirmation ' : 'Confirmed '}<time dateTime={receipt}>{activityDate(receipt, zone)}</time></span>}
        {post.title ? <span className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere] leading-tight">{post.title}</span> : null}
        <span className="flex min-w-0 items-start gap-1 text-ink-secondary @max-[7rem]/card:flex-col @max-[7rem]/card:gap-0.5">
          {/* The mark's place in a card too narrow to hold it on the time line: a line of its own above the words, so they keep the card's width and break between words. */}
          <span className="mt-0.5 hidden items-center gap-0.5 [&_svg]:size-3.5 @max-[7rem]/card:flex">
            <NetworkMarks posts={rows} max={CHIP_MARKS} />
          </span>
          <span className={`min-w-0 [overflow-wrap:break-word] ${long ? 'line-clamp-4' : 'line-clamp-2 text-xs max-lg:text-sm'}`}>{words === post.title ? null : words}</span>
        </span>
        {/* Who scheduled it, when an AI assistant did: on a wide card; a narrow one says it to screen readers, and the open post shows it. */}
        {scheduledByLine(rows) ? <span className={long ? 'truncate text-xs text-ink-secondary' : 'sr-only'}>{`${scheduledByLine(rows)}.`}</span> : null}
        {notes.map((note) => (
          <span key={note} className={`text-xs [overflow-wrap:anywhere] ${failed ? 'text-not-posted-foreground' : 'text-needs-you-foreground'}`}>
            {note}
          </span>
        ))}
        {/* The part that did not post, when another part did: where the post went, as the post pane says it. */}
        {group.partly ? <span className={`text-xs [overflow-wrap:anywhere] ${failed ? 'text-not-posted-foreground' : 'text-needs-you-foreground'}`}>{group.partly}</span> : null}
        {changedHere ? <span className="text-xs text-needs-you-foreground">Edited · post not updated</span> : null}
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={menuButton} onKeyDown={toCard} variant="ghost" size="icon-sm" tabIndex={-1} aria-label={moreName(name, group)} className="absolute top-0.5 right-0.5 size-6 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={actions.postHref(post.draftId)} scroll={false}>
              {/* A failed post is opened to pick a time and schedule it again. */}
              {menu.includes('schedule_again') ? 'Schedule again' : 'Open'}
            </Link>
          </DropdownMenuItem>
          {menu.includes('change_time') ? <DropdownMenuItem onSelect={() => actions.changeTime(rows)}>Change time</DropdownMenuItem> : null}
          {undo ? <DropdownMenuItem onSelect={undo}>Undo last move</DropdownMenuItem> : null}
          {menu.includes('move_to_drafts') ? <DropdownMenuItem onSelect={() => actions.moveToDrafts(post, nextItem())}>Move to drafts</DropdownMenuItem> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The states a chip says in words, since colour alone must not carry them. */
const CHIP_WORD: Partial<Record<PostSummary['state'], string>> = { failed: 'Failed', on_hold: 'On hold', posting: 'Posting now', checking: 'Checking' };

/**
 * A post as a chip in a day of the month: time, network mark and title (or first words) in the state's colour. A state that
 * is news (Failed, On hold, Posting now, Checking) is the chip's first word; the others are said for screen readers. A
 * scheduled post whose draft has words the post lacks carries a pencil mark. Not a Tab stop: the keyboard moves
 * between days and opens one with Enter.
 */
export const PostChip = memo(
  function PostChip({ group, zone, drag }: { group: PostGroup<PostSummary>; zone: string; drag: DragControl }) {
    const actions = useCalendarActions();
    const post = group.rows[0]!;
    const rows = group.rows;
    const receipt = latestConfirmation(rows);
    const movable = drag.enabled;
    const now = Date.now();
    const deliveryUnconfirmed = couldStillAppear(post);
    const waiting = rows.some(waitsForAnotherPost);
    const laterSlot = rows.some((row) => (assignedLaterSlot(row) ?? 0) > now);
    const slotPassed = rows.some((row) => assignedLaterSlot(row) !== null);
    const word = deliveryUnconfirmed ? 'Check' : waiting ? 'Waiting' : laterSlot ? 'Later time' : slotPassed ? 'Time passed' : needsYou(post) ? NEEDS_YOU : CHIP_WORD[post.state];
    const delayNotes = rows.flatMap((row) => {
      if (!couldStillAppear(row) && !waitsForAnotherPost(row) && assignedLaterSlot(row) === null) return [];
      const note = rowNote(row, { zone, now });
      return note ? [note] : [];
    });
    const receiptNote = receipt ? `${rows.length > 1 ? 'Latest confirmation' : 'Confirmed'} ${activityDate(receipt, zone)}.` : null;
    const notes = [...new Set([...delayNotes, ...(group.partly ? [group.partly] : []), ...(receiptNote ? [receiptNote] : [])])].join(' ');
    return (
      <Link
        href={actions.postHref(post.draftId)}
        scroll={false}
        tabIndex={-1}
        data-post-id={post.id}
        data-post-ids={rows.map((row) => row.id).join(' ')}
        data-draft-id={post.draftId}
        data-dragging={drag.dragged?.kind === 'post' && drag.dragged.post.id === post.id ? '' : undefined}
        title={notes || undefined}
        {...dragSource(drag, { kind: 'post', post, group: rows }, movable)}
        className={`flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-[filter,opacity] duration-150 select-none hover:brightness-95 data-dragging:opacity-50 pointer-fine:min-h-6 pointer-coarse:min-h-11 ${movable && canMove(post) ? 'cursor-grab' : ''} ${STATE_FILL[toneOf(post)]}`}
      >
        <time dateTime={post.publishAt} className="shrink-0 font-semibold"><span className="sr-only">Scheduled for </span>{timeWords(Date.parse(post.publishAt), zone)}</time>
        <NetworkMarks posts={rows} max={CHIP_MARKS} />
        {word ? <span className="shrink-0 font-semibold">{word}</span> : <span className="sr-only">{`${STATE_WORDS[post.state]}. `}</span>}
        {rows.some((row) => row.changed && row.state === 'scheduled') ? (
          <span title="Edited · post not updated" className="inline-flex shrink-0 items-center">
            <PencilLine aria-hidden="true" className="size-3" />
            <span className="sr-only">Edited, post not updated. </span>
          </span>
        ) : null}
        <span className="truncate font-medium">{post.title || post.excerpt || 'No text yet'}</span>
        {post.title && post.excerpt && post.excerpt !== post.title ? <span className="sr-only">{` ${post.excerpt}`}</span> : null}
        {/* A chip keeps the full delivery and timing notes for screen readers and on hover. */}
        {notes ? <span className="sr-only">{` ${notes}`}</span> : null}
      </Link>
    );
  },
  // The drag control is new on every pointer move; a chip changes only with its post or when it is the one dragged.
  (before, after) =>
    before.group.rows.length === after.group.rows.length &&
    before.group.partly === after.group.partly &&
    before.group.rows.every((row, index) => row === after.group.rows[index]) &&
    before.zone === after.zone &&
    before.drag.enabled === after.drag.enabled &&
    before.drag.press === after.drag.press &&
    (before.drag.dragged?.kind === 'post' && before.drag.dragged.post.id === before.group.rows[0]?.id) === (after.drag.dragged?.kind === 'post' && after.drag.dragged.post.id === after.group.rows[0]?.id),
);
