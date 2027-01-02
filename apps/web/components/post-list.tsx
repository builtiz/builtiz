'use client';

import type { PostSummary, PostView } from '@builtiz/contracts';
import { ArrowRight, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { rowAfterKey } from '../lib/draft-list';
import { changeTimeWithUndo, changeWholeTimeWithUndo, moveWholeToDraftsWithUndo } from '../lib/post-actions';
import { groupRows } from '../lib/post-groups';
import { loadMorePosts, loadPosts, searchPosts, usePostCounts, usePosts, OUT_OF_DATE } from '../lib/posts-store';
import { missedNotice, SCHEDULING } from '../lib/missed-posts';
import { NO_SOCIAL_ACCOUNT, rowActions, planRoomNote } from '../lib/schedule-actions';
import { giveNewTimesNow, useGivingNewTimes } from '../lib/social-post-actions';
import { connectedOf, couldStillAppear, needsYou, rowNote, testNetworkNote } from '../lib/social-accounts';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { activityDate, latestConfirmation } from '../lib/activity-date';
import { canChangeTime, aheadGroup, pastGroup, rowWords, timesInWords } from '../lib/schedule-times';
import { useTimeZone } from '../lib/time-zone';
import { EmptyState } from './empty-state';
import { FollowUp } from './follow-up';
import { moreName, NetworkMarks } from './network-mark';
import { Notice } from './notice';
import { StateBadge } from './post-state';
import { scheduledByLine } from '@/lib/assistants';
import { ScheduleSheet } from './schedule-sheet-lazy';
import { sectionsOf } from '@/lib/list-sections';

/**
 * The Scheduled, the Posted or the Failed list of Write: each row says when first, then what, its state, and holds its
 * actions. Scheduled is soonest first, grouped by time ahead; Posted is newest first. A row opens its draft.
 * The list's rules are in lib/posts-store.ts; the actions' in lib/schedule-actions.ts.
 */
export function PostList({ view, openDraftId }: { view: PostView; openDraftId: string | null }) {
  const { list, now } = usePosts(view);
  const searching = usePostCounts().search.trim() !== '';
  const zone = useTimeZone();
  const social = useSocialAccounts();
  const connectedCount = connectedOf(social.accounts).length;
  const { status, posts, next, loadingMore, moreFailed, stale } = list;
  const giving = useGivingNewTimes();
  // The missed posts in the rows held, never while a search narrows them: the press acts on exactly those.
  const missed = view === 'scheduled' && status === 'ready' && !stale ? missedNotice(posts, searching) : null;
  const ref = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const [keyRow, setKeyRow] = useState<string | null>(null);
  const [moving, setMoving] = useState<PostSummary[] | null>(null);
  /** A post of the row whose "…" opened Change time: the keyboard goes back to that row's button when the sheet closes. Its row's key holds the time, so the post finds it after a change. */
  const movedFrom = useRef<string | null>(null);
  // One row per post as people see it, with a mark per account; it splits when times or states differ (lib/post-groups.ts).
  const groups = useMemo(() => groupRows(posts), [posts]);
  /** The day group a row is listed under: ahead for scheduled posts, past for the others. */
  const groupOf = (item: (typeof groups)[number]) => {
    const row = item.rows[0]!;
    const time = Date.parse(view === 'posted' ? (latestConfirmation(item.rows) ?? row.publishAt) : row.publishAt);
    return view === 'scheduled' ? aheadGroup(time, zone.shown, now) : pastGroup(time, zone.shown, now);
  };
  const tabRow = groups.some((group) => group.key === keyRow) ? keyRow : (groups.find((group) => group.draftId === openDraftId)?.key ?? groups[0]?.key);

  const moveInList = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (!(event.target as HTMLElement).matches('[data-row]')) return;
      const to = rowAfterKey(
        groups.map((group) => group.key),
        tabRow ?? undefined,
        event.key,
      );
      if (to === null) return;
      event.preventDefault();
      setKeyRow(to);
      ref.current?.querySelector<HTMLElement>(`[data-row="${to}"]`)?.focus();
    },
    [groups, tabRow],
  );

  const confirmMove = useCallback(
    async (at: number): Promise<string | null> => {
      if (!moving?.[0]) return null;
      // A post on several accounts moves every account still waiting, with one Undo.
      return moving.length === 1 ? changeTimeWithUndo(moving[0], at, zone.shown, zone.account) : changeWholeTimeWithUndo(moving, at, zone.shown, zone.account);
    },
    [moving, zone.account, zone.shown],
  );

  const moveToDrafts = useCallback(
    (post: PostSummary) => {
      // The whole post: every account still waiting goes back to drafts, with Undo.
      void moveWholeToDraftsWithUndo(post.draftId, zone.account).then((moved) => {
        // The keyboard stays in the list, on the row that took this one's place.
        if (moved) requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus());
      });
    },
    [zone.account],
  );

  return (
    <>
      {/* Only while it is true: once a social account is connected, each row names where its post goes. */}
      {view === 'scheduled' && social.status === 'ready' && social.accounts.length === 0 ? (
        <div className="flex flex-col gap-2 p-2.5 pb-0">
          <Notice tone="note" role="status">
            {NO_SOCIAL_ACCOUNT}
          </Notice>
        </div>
      ) : null}
      {/* Posts whose time passed while they waited: one press gives each the next open time (lib/missed-posts.ts). */}
      {missed ? (
        <div className="flex flex-col gap-2 p-2.5 pb-0">
          <Notice
            role="status"
            actions={
              <Button variant="outline" size="sm" aria-disabled={giving || undefined} className="max-w-full pointer-coarse:h-11 aria-disabled:cursor-wait aria-disabled:opacity-60" onClick={() => void giveNewTimesNow(zone.account, zone.shown, { posts: missed.posts })}>
                {giving ? SCHEDULING : missed.button}
              </Button>
            }
          >
            {missed.words}
          </Notice>
        </div>
      ) : null}
      {status === 'idle' || status === 'loading' ? (
        <div className="flex flex-col gap-4 p-4">
          <span role="status" className="sr-only">
            {view === 'scheduled' ? 'Loading your scheduled posts…' : view === 'failed' ? 'Loading your failed posts…' : 'Loading your posts…'}
          </span>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      ) : null}
      {status === 'failed' ? (
        <EmptyState
          role="alert"
          title="Builtiz couldn't load these posts"
          action={
            <Button variant="secondary" onClick={() => loadPosts(view)}>
              Try again
            </Button>
          }
        >
          <p>Nothing was changed. Check your internet, then try again.</p>
        </EmptyState>
      ) : null}
      {status === 'turned_off' ? (
        <EmptyState title="Posts are not turned on here yet">
          <p>This copy of Builtiz can't schedule posts yet. Nothing was changed.</p>
        </EmptyState>
      ) : null}
      {status === 'ready' && !stale && next === null && posts.length === 0 && searching ? (
        <EmptyState
          title="No post has these words"
          action={
            <Button variant="secondary" onClick={() => searchPosts('')}>
              Clear search
            </Button>
          }
        >
          <p>Builtiz looked in every title and text of this list.</p>
        </EmptyState>
      ) : null}
      {status === 'ready' && !stale && next === null && posts.length === 0 && !searching ? (
        view === 'scheduled' ? (
          <EmptyState title="Nothing scheduled yet">
            <p>Open a draft and press Schedule, or press a suggested time in the Calendar.</p>
          </EmptyState>
        ) : view === 'failed' ? (
          <EmptyState title="No failed posts">
            <p>A post that fails appears here, with what to do next.</p>
          </EmptyState>
        ) : (
          <EmptyState title="Nothing posted yet">
            <p>Your posts appear here once they are posted.</p>
          </EmptyState>
        )
      ) : null}
      {status === 'ready' && stale ? (
        <div role="status" className="px-4 py-2 text-sm">
          <p>{OUT_OF_DATE}</p>
          <Button variant="secondary" onClick={() => loadPosts(view, true)}>Refresh posts</Button>
        </div>
      ) : null}
      {status === 'ready' && (posts.length > 0 || next !== null) ? (
        <>
          <div ref={ref} data-keep-scroll={view} onKeyDown={moveInList} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1.5">
            {/* Rows are grouped by day (Today, Earlier…): each group is a heading and its own list. */}
            {sectionsOf(groups, groupOf).map((section, s) => (
              <div key={`${section.label}-${section.items[0]!.index}`} className="flex flex-col gap-0.5">
                <h2
                  id={`${headingId}-${s}`}
                  className={`flex items-baseline justify-between gap-3 px-3 pb-1 text-xs font-semibold text-ink-secondary ${s === 0 ? 'pt-1' : 'pt-2.5'}`}
                >
                  {section.label}
                  {/* Which zone the times are in, once, at the end of the first heading: the Calendar's words. */}
                  {s === 0 ? <span className="font-normal text-muted-foreground">{timesInWords(zone.shown)}</span> : null}
                </h2>
                <ul aria-labelledby={`${headingId}-${s}`} className="flex flex-col gap-0.5">
                  {section.items.map(({ item }) => {
                    const post = item.rows[0]!;
                    const rows = item.rows;
                    const confirmed = view === 'posted' ? latestConfirmation(rows) : null;
                    const stamp = confirmed ?? post.publishAt;
                    const stampId = `${headingId}-time-${post.id}`;
                    const label = confirmed ? (rows.length > 1 ? 'Latest confirmation' : 'Confirmed') : view === 'scheduled' ? 'Scheduled for' : 'Planned for';
                    const open = post.draftId === openDraftId;
                    // A draft split into several rows: each is highlighted, and the first is the one marked as open.
                    const current = open && groups.find((other) => other.draftId === post.draftId) === item;
                    const inTabOrder = item.key === tabRow ? 0 : -1;
                    // Decided by a row that can still change its time, when the post has one (a post on several accounts).
                    const actions = rowActions(rows.find((row) => canChangeTime(row)) ?? post);
                    const notes = [...new Set(rows.map((row) => rowNote(row, { zone: zone.shown, now })).filter((note): note is string => note !== null))];
                    const changedHere = rows.some((row) => row.changed && row.state === 'scheduled');
                    return (
                      <li key={item.key}>
                        <div
                          className={`group flex items-center rounded-lg pr-1 transition-colors duration-150 hover:bg-muted focus-within:bg-muted ${open ? 'bg-muted' : view === 'failed' ? 'bg-card' : ''} ${view === 'failed' ? 'border border-border/80' : ''}`}
                        >
                        <Link
                          href={`/drafts/${post.draftId}?view=${view}`}
                          data-row={item.key}
                          data-post-id={post.id}
                          data-post-ids={rows.map((row) => row.id).join(' ')}
                          tabIndex={inTabOrder}
                          aria-current={current ? 'page' : undefined}
                          onFocus={() => setKeyRow(item.key)}
                          className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-2.5"
                        >
                          {/* When first: it is what the person scans this list for. */}
                          <time id={stampId} dateTime={stamp} className="text-xs font-semibold text-foreground">
                            {label} {view === 'scheduled' ? rowWords(Date.parse(stamp), zone.shown, now) : activityDate(stamp, zone.shown)}
                          </time>
                          {/* A post with no title is named by how it starts, as a draft is, so no two rows read the same. */}
                          <span className={post.title ? 'truncate font-semibold' : 'line-clamp-2 [overflow-wrap:anywhere]'}>{post.title || post.excerpt || 'Untitled post'}</span>
                          {post.title ? <span className="truncate text-ink-secondary">{post.excerpt}</span> : null}
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            {/* The list already says its own state: a row's badge shows only when it differs (On hold in Scheduled, say). */}
                            {post.state !== view || needsYou(post) || couldStillAppear(post) ? <StateBadge state={post.state} needsYou={needsYou(post)} deliveryUnconfirmed={couldStillAppear(post)} /> : null}
                            {changedHere ? <Badge variant="needs-you">Edited · post not updated</Badge> : null}
                            {/* One mark and name per account: the post goes to each. Three at most, then "+N"; all are said and on hover. */}
                            <NetworkMarks posts={rows} max={3} named />
                            {scheduledByLine(rows) ? <span className="max-w-full truncate text-xs text-ink-secondary">{scheduledByLine(rows)}</span> : null}
                          </span>
                          {notes.map((note) => (
                            <span key={note} className="text-xs text-ink-secondary">
                              {note}
                            </span>
                          ))}
                          {view === 'failed' ? (
                            <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-link">
                              Review delivery <ArrowRight className="size-3.5" aria-hidden="true" />
                            </span>
                          ) : null}
                        </Link>
                        {view === 'posted' && zone.account ? <FollowUp draftId={post.draftId} owner={zone.account} iconOnly title={post.title || post.excerpt} tabIndex={inTabOrder} /> : null}
                        {actions.length > 0 ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                tabIndex={inTabOrder}
                                data-row-menu={item.key}
                                aria-describedby={stampId}
                                aria-label={moreName(post.title || post.excerpt || 'Untitled post', item)}
                                className="mt-1.5 self-start pointer-coarse:size-11"
                              >
                                <Ellipsis aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {/* An uncertain delivery needs review before a retry. */}
                              {actions.includes('schedule_again') ? (
                                <DropdownMenuItem asChild>
                                  <Link href={`/drafts/${post.draftId}?view=${view}`}>{rows.some(couldStillAppear) ? 'Check delivery' : 'Schedule again'}</Link>
                                </DropdownMenuItem>
                              ) : null}
                              {actions.includes('change_time') ? <DropdownMenuItem
                                  onSelect={() => {
                                    movedFrom.current = post.id;
                                    setMoving(rows);
                                  }}
                                >
                                  Change time
                                </DropdownMenuItem> : null}
                              <DropdownMenuItem onSelect={() => moveToDrafts(post)}>Move to drafts</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {next !== null ? (
              <div className="p-1.5">
                {moreFailed ? <p role="alert" className="mb-2 text-sm">Builtiz couldn't load more posts.</p> : null}
                <Button variant="secondary" className="w-full" aria-disabled={loadingMore || stale} onClick={() => loadMorePosts(view)}>
                  {loadingMore ? 'Loading more posts…' : moreFailed ? 'Try again' : 'Show more posts'}
                </Button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
      {moving ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setMoving(null))}
          mode="change_time"
          zone={zone.shown}
          note={planRoomNote(moving, zone.shown, Date.now()) ?? (moving[0] ? testNetworkNote(moving[0].network, connectedCount, social.accounts.length) : null)}
          current={Date.parse(moving[0]?.publishAt ?? new Date().toISOString())}
          onConfirm={confirmMove}
          onCloseAutoFocus={(event) => {
            // After a change the row may have moved: the keyboard follows it. Else back to its menu button.
            const id = movedFrom.current;
            const back = id ? ref.current?.querySelector(`[data-post-ids~="${CSS.escape(id)}"]`)?.closest('li')?.querySelector<HTMLElement>('[data-row-menu]') : null;
            if (!back) return;
            event.preventDefault();
            back.focus();
          }}
        />
      ) : null}
    </>
  );
}
