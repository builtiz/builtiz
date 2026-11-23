'use client';

import type { PostSummary, PostView } from '@builtiz/contracts';
import { Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { rowAfterKey } from '../lib/draft-list';
import { actionsFor, moveToDraftsWithUndo, changeTimeWithUndo } from '../lib/post-actions';
import { loadMorePosts, loadPosts, searchPosts, usePostCounts, usePosts } from '../lib/posts-store';
import { missedNotice, SCHEDULING } from '../lib/missed-posts';
import { NO_SOCIAL_ACCOUNT, rowActions } from '../lib/schedule-actions';
import { giveNewTimesNow, useGivingNewTimes } from '../lib/social-post-actions';
import { connectedOf, needsYou, rowNote, testNetworkNote } from '../lib/social-accounts';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { aheadGroup, pastGroup, rowWords, zoneSentence } from '../lib/schedule-times';
import { useTimeZone } from '../lib/time-zone';
import { EmptyState } from './empty-state';
import { PostNetwork } from './network-mark';
import { Notice } from './notice';
import { StateBadge } from './post-state';
import { ScheduleSheet } from './schedule-sheet-lazy';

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
  const { status, posts, next, loadingMore, stale } = list;
  const giving = useGivingNewTimes();
  // The missed posts in the rows held, never while a search narrows them: the press acts on exactly those.
  const missed = view === 'scheduled' && status === 'ready' ? missedNotice(posts, searching) : null;
  const ref = useRef<HTMLUListElement>(null);
  const [keyRow, setKeyRow] = useState<string | null>(null);
  const [moving, setMoving] = useState<PostSummary | null>(null);
  /** The row whose "…" opened Change time: the keyboard goes back to that button when the sheet closes. */
  const movedFrom = useRef<string | null>(null);
  const tabRow = posts.some((post) => post.id === keyRow) ? keyRow : (posts.find((post) => post.draftId === openDraftId)?.id ?? posts[0]?.id);

  const moveInList = useCallback(
    (event: KeyboardEvent<HTMLUListElement>) => {
      if (!(event.target as HTMLElement).matches('[data-row]')) return;
      const to = rowAfterKey(
        posts.map((post) => post.id),
        tabRow ?? undefined,
        event.key,
      );
      if (to === null) return;
      event.preventDefault();
      setKeyRow(to);
      ref.current?.querySelector<HTMLElement>(`[data-row="${to}"]`)?.focus();
    },
    [posts, tabRow],
  );

  const confirmMove = useCallback(
    async (at: number): Promise<string | null> => {
      if (!moving) return null;
      const problem = await changeTimeWithUndo(moving, at, zone.shown, zone.account);
      if (problem) return problem;
      return null;
    },
    [moving, zone.account, zone.shown],
  );

  const moveToDrafts = useCallback(
    (post: PostSummary) => {
      void moveToDraftsWithUndo(post.id, zone.account).then((moved) => {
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
      {status === 'ready' && posts.length === 0 && searching ? (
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
      {status === 'ready' && posts.length === 0 && !searching ? (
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
      {status === 'ready' && posts.length > 0 ? (
        <>
          <p className="px-4 pt-2.5 text-xs text-ink-secondary">
            {zoneSentence(zone.shown)}
            {stale ? " Builtiz couldn't check these just now. They may be out of date." : null}
          </p>
          <ul ref={ref} data-keep-scroll={view} onKeyDown={moveInList} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1.5">
            {posts.map((post, index) => {
              const at = Date.parse(view === 'posted' ? (post.postedAt ?? post.publishAt) : post.publishAt);
              const groupOf = (row: PostSummary) => {
                const time = Date.parse(view === 'posted' ? (row.postedAt ?? row.publishAt) : row.publishAt);
                return view === 'scheduled' ? aheadGroup(time, zone.shown, now) : pastGroup(time, zone.shown, now);
              };
              const group = groupOf(post);
              const before = posts[index - 1];
              const startsGroup = !before || groupOf(before) !== group;
              const open = post.draftId === openDraftId;
              const inTabOrder = post.id === tabRow ? 0 : -1;
              const actions = rowActions(post.state);
              const note = rowNote(post);
              return [
                startsGroup ? (
                  <li key={`group-${group}`} role="presentation" className="px-3 pt-2.5 pb-1 text-xs font-semibold text-ink-secondary first:pt-1">
                    {group}
                  </li>
                ) : null,
                <li
                  key={post.id}
                  className={`group flex items-center rounded-lg pr-1 transition-colors duration-150 hover:bg-muted focus-within:bg-muted ${open ? 'bg-muted' : ''}`}
                >
                  <Link
                    href={`/drafts/${post.draftId}?view=${view}`}
                    data-row={post.id}
                    data-post-id={post.id}
                    tabIndex={inTabOrder}
                    aria-current={open ? 'page' : undefined}
                    onFocus={() => setKeyRow(post.id)}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-2.5"
                  >
                    {/* When first: it is what the person scans this list for. */}
                    <span className="text-xs font-semibold text-foreground">{rowWords(at, zone.shown, now)}</span>
                    {/* A post with no title is named by how it starts, as a draft is, so no two rows read the same. */}
                    <span className="truncate font-semibold">{post.title || post.excerpt || 'Untitled post'}</span>
                    {post.title ? <span className="truncate text-ink-secondary">{post.excerpt}</span> : null}
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      <StateBadge state={post.state} needsYou={needsYou(post)} />
                      {post.changed && post.state === 'scheduled' ? <Badge variant="needs-you">Edited · post not updated</Badge> : null}
                      <PostNetwork post={post} />
                    </span>
                    {note ? <span className="text-xs text-ink-secondary">{note}</span> : null}
                  </Link>
                  {actions.length > 0 ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          tabIndex={inTabOrder}
                          data-row-menu={post.id}
                          aria-label={`More for ${post.title || post.excerpt || 'Untitled post'}`}
                          className="mt-1.5 self-start pointer-coarse:size-11"
                        >
                          <Ellipsis aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {/* A failed post is opened to pick a time and schedule it again. */}
                        {actions.includes('schedule_again') ? (
                          <DropdownMenuItem asChild>
                            <Link href={`/drafts/${post.draftId}?view=${view}`}>Schedule again</Link>
                          </DropdownMenuItem>
                        ) : null}
                        {actions.includes('change_time') ? <DropdownMenuItem
                            onSelect={() => {
                              movedFrom.current = post.id;
                              setMoving(post);
                            }}
                          >
                            Change time
                          </DropdownMenuItem> : null}
                        <DropdownMenuItem onSelect={() => moveToDrafts(post)}>Move to drafts</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </li>,
              ];
            })}
            {next !== null ? (
              <li className="p-1.5">
                <Button variant="secondary" className="w-full" aria-disabled={loadingMore} onClick={() => loadMorePosts(view)}>
                  {loadingMore ? 'Loading more posts…' : 'Show more posts'}
                </Button>
              </li>
            ) : null}
          </ul>
        </>
      ) : null}
      {moving ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setMoving(null))}
          mode="change_time"
          zone={zone.shown}
          note={testNetworkNote(moving.network, connectedCount, social.accounts.length)}
          current={Date.parse(moving.publishAt)}
          onConfirm={confirmMove}
          onCloseAutoFocus={(event) => {
            // After a change the row may have moved: the keyboard follows it. Else back to its menu button.
            const back = ref.current?.querySelector<HTMLElement>(`[data-row-menu="${movedFrom.current}"]`);
            if (!back) return;
            event.preventDefault();
            back.focus();
          }}
        />
      ) : null}
    </>
  );
}
