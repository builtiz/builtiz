'use client';

import type { PostSummary } from '@builtiz/contracts';
import Link from 'next/link';
import { canMove } from '../../lib/calendar-dates';
import { timeWords } from '../../lib/schedule-times';
import { StateBadge, STATE_FILL, STATE_WORDS } from '../post-state';
import { beginDrag, type DragControl } from './drag';

/**
 * A post on the Calendar: its time, its state in its colour and in words, and the start of its text. It opens
 * the post's draft. With a mouse, a scheduled post can be dragged to another day or a suggested time.
 */
export function PostCard({ post, zone, long, drag }: { post: PostSummary; zone: string; long?: boolean; drag: DragControl }) {
  const at = Date.parse(post.publishAt);
  const movable = drag.enabled && canMove(post);
  const failed = post.state === 'failed';
  const words = post.excerpt || post.title || 'No text yet';
  return (
    <Link
      href={`/drafts/${post.draftId}`}
      draggable={movable}
      onDragStart={movable ? (event) => (beginDrag(event, post.id), drag.start({ kind: 'post', post }, event)) : (event) => event.preventDefault()}
      onDragEnd={movable ? drag.end : undefined}
      data-dragging={drag.dragged?.kind === 'post' && drag.dragged.post.id === post.id ? '' : undefined}
      className={`flex min-w-0 flex-col gap-1 rounded-lg border p-2 text-left transition-colors duration-150 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-dragging:opacity-50 pointer-coarse:min-h-11 ${
        failed ? 'border-not-posted-foreground/30 bg-not-posted hover:bg-not-posted' : 'bg-card'
      } ${movable ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="text-xs font-semibold tabular-nums text-foreground">{timeWords(at, zone)}</span>
        <StateBadge state={post.state} />
      </span>
      {long && post.title ? <span className="truncate font-semibold">{post.title}</span> : null}
      <span className={`[overflow-wrap:anywhere] text-ink-secondary ${long ? 'line-clamp-4' : 'line-clamp-2 text-xs'}`}>{words}</span>
      {failed ? <span className="text-xs text-not-posted-foreground">Nothing was posted.</span> : null}
      {long && post.changed && post.state === 'scheduled' ? <span className="text-xs text-needs-you-foreground">Changes not in the post yet</span> : null}
    </Link>
  );
}

/** A post as a chip in a day of the month: time and first words in the state's colour, the state said for screen readers. */
export function PostChip({ post, zone, drag }: { post: PostSummary; zone: string; drag: DragControl }) {
  const movable = drag.enabled && canMove(post);
  return (
    <Link
      href={`/drafts/${post.draftId}`}
      draggable={movable}
      onDragStart={movable ? (event) => (beginDrag(event, post.id), drag.start({ kind: 'post', post }, event)) : (event) => event.preventDefault()}
      onDragEnd={movable ? drag.end : undefined}
      className={`block truncate rounded px-1.5 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring ${STATE_FILL[post.state]}`}
    >
      <span className="font-semibold tabular-nums">{timeWords(Date.parse(post.publishAt), zone)}</span> <span className="sr-only">{`${STATE_WORDS[post.state]}. `}</span>
      {post.excerpt || post.title || 'No text yet'}
    </Link>
  );
}
