'use client';

import { Ellipsis, Plus, RefreshCw, Search } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { say } from '../lib/toasts';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { writeListAddress, writeListOf, type WriteList } from '../lib/calendar-address';
import { searchPosts, usePostCounts } from '../lib/posts-store';
import { deleteWithUndo } from '../lib/delete-draft';
import { createDraft, newId, readDraft, TITLE_MAX } from '../lib/drafts-api';
import { activityDate } from '../lib/activity-date';
import { useTimeZone } from '../lib/time-zone';
import { ageGroup, timeAgo, LIST_WORDS, listFolds, rowAfterKey } from '../lib/draft-list';
import { sectionsOf } from '../lib/list-sections';
import { loadDrafts, loadMoreDrafts, searchDrafts, useDrafts } from '../lib/drafts-store';
import { flushOpenDraft } from '../lib/use-draft-saver';
import { EmptyState } from './empty-state';
import { Section } from './section';
import { WriteFoldContext, type WriteFold } from './write-fold';

// The lists of posts load when one is first opened, not with the page.
const PostList = dynamic(() => import('./post-list').then((piece) => piece.PostList), { ssr: false, loading: () => <ListLoading /> });

function ListLoading() {
  return (
    <div className="flex flex-col gap-4 p-4">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-full" />
        </div>
      ))}
    </div>
  );
}


/**
 * The Write screen: the lists on the left, the open draft on the right. One filter at the top of the list chooses
 * Drafts, Scheduled or Posted, each with its count, plus Failed while there are failed posts; the choice is in the
 * address (`/?view=scheduled`), so a link and Back open the same list. The list stays while drafts are opened, so moving between drafts is
 * one click. On a narrow window there is room for one pane: the list at
 * Write, the draft once one is open.
 *
 * This is the pattern for any place with many items (docs/design-system.md).
 * An open draft needs room for its words and its rail: under 1600 px of window the list folds into a "Drafts 3"
 * button at the top left of the draft (lib/draft-list.ts `listFolds`), which opens the list over the draft from
 * the left; the draft stays open behind it, and a row pressed there opens in its place. One white work surface
 * holds the list and the draft, a hairline between them.
 */
export function WriteFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const draftOpen = path.startsWith('/drafts/');
  const openId = draftOpen ? path.slice('/drafts/'.length) : null;
  const { status, drafts, search, total, now, next, loadingMore, moreFailed, refreshing, stale } = useDrafts();
  const { shown: zone } = useTimeZone();
  // The counts beside the filter come from one light read; a list of posts is read only when it is opened.
  const { counts: totals, search: postSearch } = usePostCounts();
  const view = writeListOf(useSearchParams().toString());
  const anyFailed = view === 'failed' || (totals?.failed ?? 0) > 0;
  const lists: WriteList[] = anyFailed ? ['drafts', 'scheduled', 'posted', 'failed'] : ['drafts', 'scheduled', 'posted'];
  const countOf = (name: WriteList) => (name === 'drafts' ? total : (totals?.[name] ?? null));
  const searching = search.trim() !== '';
  const list = useRef<HTMLDivElement>(null);
  const headingId = useId();
  /** The row the keyboard is on. The list is one Tab stop; arrow keys move inside it. */
  const [keyRow, setKeyRow] = useState<string | null>(null);
  const tabRow = drafts.some((draft) => draft.id === keyRow) ? keyRow : drafts.some((draft) => draft.id === openId) ? openId : drafts[0]?.id;

  // Nobody should meet an empty screen: with no drafts at all, a blank draft is ready to type in.
  useEffect(() => {
    if (view === 'drafts' && status === 'ready' && !stale && total === 0 && drafts.length === 0 && !searching && path === '/') router.replace('/drafts/new');
  }, [drafts.length, path, router, searching, stale, status, total, view]);

  const moveInList = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // Only from a row itself. Keys pressed in a row's open menu belong to the menu.
      if (!(event.target as HTMLElement).matches('[data-row]')) return;
      const to = rowAfterKey(
        drafts.map((draft) => draft.id),
        tabRow ?? undefined,
        event.key,
      );
      if (to === null) return;
      event.preventDefault();
      setKeyRow(to);
      list.current?.querySelector<HTMLElement>(`[data-row="${to}"]`)?.focus();
    },
    [drafts, tabRow],
  );

  /** Makes a second draft with the same title and text, and opens it. */
  const duplicate = useCallback(
    async (id: string) => {
      const copyId = newId();
      try {
        // The copy is of the newest text, also what was typed a moment ago in the open draft.
        await flushOpenDraft(id);
        const original = await readDraft(id);
        // Cut by whole characters, so an emoji at the end is never cut in half.
        const title = original.title ? Array.from(`Copy of ${original.title}`).slice(0, TITLE_MAX).join('') : '';
        await createDraft({ id: copyId, title, text: original.text });
      } catch {
        say("Builtiz couldn't confirm the copy. Check Drafts before trying again.", { tone: 'failed' });
        return;
      }
      loadDrafts(true);
      router.push(`/drafts/${copyId}`);
    },
    [router],
  );

  const onDelete = useCallback(
    async (id: string) => {
      if (!(await deleteWithUndo(id))) return;
      if (id === openId) router.push('/');
      // The keyboard stays in the list: focus moves to the row that took the deleted one's place.
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus());
    },
    [openId, router],
  );

  // The list folded into the draft's button: open over the draft, until a row opens or the window is wide again.
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => setListOpen(false), [path]);
  useEffect(() => {
    if (!listOpen) return;
    const shut = () => {
      if (!listFolds(window.innerWidth, true)) setListOpen(false);
    };
    window.addEventListener('resize', shut);
    return () => window.removeEventListener('resize', shut);
  }, [listOpen]);
  const fold: WriteFold = useMemo(
    () => ({
      countOf: (name) => (name === 'drafts' ? total : (totals?.[name] ?? null)),
      open: (name) => {
        if (name !== view) router.replace(writeListAddress(name, path), { scroll: false });
        setListOpen(true);
      },
    }),
    // countOf reads the counts: it changes with them.
    [total, totals, view, path, router],
  );

  const count = drafts.length;
  const refreshDrafts = (
    <Button variant="ghost" size="sm" aria-disabled={refreshing || loadingMore} className="h-8 text-xs text-ink-secondary pointer-coarse:h-11"
      onClick={() => { if (!refreshing && !loadingMore) loadDrafts(true); }}>
      <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : ''} />
      {refreshing ? 'Refreshing…' : 'Refresh drafts'}
    </Button>
  );
  const listPane = (
          <Tabs value={view} onValueChange={(next) => router.replace(writeListAddress(next as WriteList, path), { scroll: false })} className="min-h-0 flex-1 gap-0">
            <div className="flex flex-col gap-2 rounded-t-2xl border-b border-input bg-rail p-2.5 lg:rounded-tr-none">
              {/* One filter for the whole list. One stop for the keyboard: arrow keys move between the lists. */}
              {/* Four lists do not fit one row of this pane: with Failed they stand two by two. */}
              <TabsList aria-label="Show" className={anyFailed ? 'grid h-auto! w-full grid-cols-2 gap-0.5' : 'w-full'}>
                {lists.map((name) => (
                  <TabsTrigger key={name} value={name} className={anyFailed ? 'h-8 pointer-coarse:h-11' : undefined}>
                    {LIST_WORDS[name]}
                    {countOf(name) ? <span className="font-normal text-muted-foreground tabular-nums">{countOf(name)}</span> : null}
                  </TabsTrigger>
                ))}
              </TabsList>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="search"
                    value={view === 'drafts' ? search : postSearch}
                    aria-label={view === 'drafts' ? 'Search your drafts' : 'Search your posts'}
                    placeholder={view === 'drafts' ? 'Search drafts' : 'Search posts'}
                    className="h-9 border-transparent bg-muted pl-8 text-body md:text-body"
                    // The store waits for typing to stop before it asks: no request per key.
                    onChange={(event) => (view === 'drafts' ? searchDrafts(event.target.value) : searchPosts(event.target.value))}
                  />
                </div>
                {/* The one orange button of the screen, unless an open draft has its own. */}
                <Button asChild variant={draftOpen ? 'secondary' : 'default'}>
                  <Link href="/drafts/new">
                    <Plus aria-hidden="true" />
                    New post
                  </Link>
                </Button>
              </div>
            </div>
            <TabsContent value="drafts" tabIndex={-1} aria-busy={status === 'loading'} className="flex min-h-0 flex-col text-body">
              {status === 'loading' ? (
                // The same shape as the rows, so nothing jumps when they arrive.
                <div className="flex flex-col gap-4 p-4">
                  <span role="status" className="sr-only">
                    Loading your drafts…
                  </span>
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="flex flex-col gap-2">
                      <Skeleton className="h-4 w-2/3" />
                      <Skeleton className="h-4 w-full" />
                    </div>
                  ))}
                </div>
              ) : null}
              {status === 'failed' ? (
                <EmptyState
                  role="alert"
                  title="Builtiz couldn't load your drafts"
                  action={
                    <Button variant="secondary" onClick={() => loadDrafts()}>
                      Try again
                    </Button>
                  }
                >
                  <p>Nothing was changed. Check your internet, then try again.</p>
                </EmptyState>
              ) : null}
              {status === 'turned_off' ? (
                <EmptyState title="Drafts are not turned on here yet">
                  <p>This copy of Builtiz can't save drafts yet. Nothing was changed.</p>
                </EmptyState>
              ) : null}
              {status === 'ready' && !stale && next === null && count === 0 && searching ? (
                <EmptyState
                  title="No draft has these words"
                  action={
                    <Button variant="secondary" onClick={() => searchDrafts('')}>
                      Clear search
                    </Button>
                  }
                >
                  <p>Builtiz looked in every title and text.</p>
                </EmptyState>
              ) : null}
              {status === 'ready' && !stale && next === null && count === 0 && !searching ? (
                <EmptyState title="Your drafts appear here" action={refreshDrafts}>
                  <p>Write your first draft. Builtiz saves it as you type.</p>
                </EmptyState>
              ) : null}
              {status === 'ready' && stale ? (
                <div role="status" className="px-4 py-2 text-sm">
                  <p>Builtiz couldn't refresh your drafts. This list may be out of date.</p>
                  {refreshDrafts}
                </div>
              ) : null}
              {status === 'ready' && (count > 0 || next !== null) ? (
                <div ref={list} data-keep-scroll="drafts" onKeyDown={moveInList} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1.5">
                  {/* Rows are grouped by age, so a long list can be scanned: each group is a heading and its own list. */}
                  {sectionsOf(drafts, (draft) => ageGroup(draft.updatedAt, now, zone)).map((section, at) => (
                    <div key={`${section.label}-${section.items[0]!.index}`} className="flex flex-col gap-0.5">
                      <div className={`flex items-center justify-between pl-3 pr-1 ${at === 0 ? '' : 'pt-2.5 pb-1'}`}>
                        <h2 id={`${headingId}-${at}`} className="text-xs font-semibold text-ink-secondary">{section.label}</h2>
                        {at === 0 && !stale ? refreshDrafts : null}
                      </div>
                      <ul aria-labelledby={`${headingId}-${at}`} className="flex flex-col gap-0.5">
                        {section.items.map(({ item: draft }) => {
                          const edited = activityDate(draft.updatedAt, zone);
                          const editId = `${headingId}-edited-${draft.id}`;
                          const open = draft.id === openId;
                          const inTabOrder = draft.id === tabRow ? 0 : -1;
                          return (
                            <li key={draft.id}>
                            <div
                              className={`group flex items-center rounded-lg pr-1 transition-colors duration-150 hover:bg-muted focus-within:bg-muted ${open ? 'bg-muted' : ''}`}
                            >
                            <Link
                              href={`/drafts/${draft.id}`}
                              data-row={draft.id}
                              tabIndex={inTabOrder}
                              aria-current={open ? 'page' : undefined}
                              onFocus={() => setKeyRow(draft.id)}
                              className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-2.5"
                            >
                              {/* A draft with no title is named by how it starts, so no two rows read the same. */}
                              <span className={draft.title ? 'truncate font-semibold' : 'line-clamp-2 [overflow-wrap:anywhere]'}>{draft.title || draft.excerpt || 'Untitled draft'}</span>
                              {draft.title ? <span className="truncate text-ink-secondary">{draft.excerpt || 'No text yet'}</span> : null}
                              <span id={editId} className="text-xs text-ink-secondary">
                                {edited ? <time dateTime={draft.updatedAt} title={timeAgo(draft.updatedAt, now)}>Edited {edited}</time> : 'Edit time unavailable'}
                              </span>
                            </Link>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  tabIndex={inTabOrder}
                                  aria-describedby={editId}
                                  aria-label={`More for ${draft.title || draft.excerpt || 'Untitled draft'}`}
                                  className="self-start mt-1.5 pointer-coarse:size-11"
                                >
                                  <Ellipsis aria-hidden="true" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem className="flex-col items-start gap-0.5" onSelect={() => void duplicate(draft.id)}>
                                  Duplicate draft
                                  <span className="text-xs text-ink-secondary">Copies the title and text only</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem variant="destructive" onSelect={() => void onDelete(draft.id)}>
                                  Delete draft
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                            </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  {next !== null ? (
                    <div className="p-1.5">
                      {moreFailed ? <p role="alert" className="mb-2 text-sm">Builtiz couldn't load more drafts.</p> : null}
                      <Button variant="secondary" className="w-full" aria-disabled={loadingMore || refreshing} onClick={loadMoreDrafts}>
                        {loadingMore ? 'Loading more drafts…' : moreFailed ? 'Try again' : 'Show more drafts'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </TabsContent>
            {lists.slice(1).map((name) => (
              <TabsContent key={name} value={name} tabIndex={-1} className="flex min-h-0 flex-col text-body">
                <PostList view={name as Exclude<WriteList, 'drafts'>} openDraftId={openId} />
              </TabsContent>
            ))}
          </Tabs>
  );
  return (
    <>
      <h1 className="sr-only">Write</h1>
      {/* One white work surface: the list and the open draft, a hairline between. From 768 px it is the window's
          height, so the draft's header and bar stay put and only the words and the rail scroll. */}
      <div className="flex min-h-0 flex-1 rounded-2xl bg-card shadow-card md:h-pane md:flex-none">
        <Section
          aria-label="Your drafts and posts"
          className={`${draftOpen ? 'hidden wide:flex' : 'flex'} w-full rounded-none bg-transparent shadow-none md:min-h-0 lg:w-list lg:shrink-0 lg:border-r lg:border-input`}
        >
          {listOpen ? null : listPane}
        </Section>

        <div
          className={`${draftOpen ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col gap-3 md:min-h-0 [&>section]:rounded-none [&>section]:bg-transparent [&>section]:shadow-none`}
        >
          <WriteFoldContext.Provider value={fold}>{children}</WriteFoldContext.Provider>
        </div>
      </div>
      {/* Folded: the list over the open draft, from the left. Esc, a press outside or the close button put it away. */}
      <Sheet open={listOpen} onOpenChange={setListOpen}>
        <SheetContent side="left" title="Your drafts and posts" className="bg-card px-0 [&>div:first-child]:mx-0 [&>div:first-child]:bg-card">
          <div className="flex min-h-0 flex-1 flex-col">{listOpen ? listPane : null}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
