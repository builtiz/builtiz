'use client';

import { Ellipsis, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  announceDraftsChanged,
  createDraft,
  deleteDraft,
  forgetBackups,
  isNotFound,
  isTurnedOff,
  listDrafts,
  onDraftsChanged,
  readDraft,
  timeAgo,
  TITLE_MAX,
  type DraftSummary,
} from '../lib/drafts';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { Section } from './section';
import { TopBar } from './top-bar';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'turned_off' } | { kind: 'ready'; drafts: DraftSummary[] };

/**
 * The Write screen: the list of drafts on the left, the open draft on the
 * right. The list stays while drafts are opened, so moving between drafts is
 * one click and the list never reloads from nothing. On a narrow window there
 * is room for one pane: the list at Write, the draft once one is open.
 */
export function WriteFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const draftOpen = path.startsWith('/drafts/');
  const openId = draftOpen ? path.slice('/drafts/'.length) : null;

  const [state, setState] = useState<State>({ kind: 'loading' });
  const [search, setSearch] = useState('');
  const [duplicateFailed, setDuplicateFailed] = useState(false);
  /** The draft the person asked to delete, while the question is open. */
  const [doomed, setDoomed] = useState<DraftSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  /** The newest request wins: an older answer that arrives late is ignored. */
  const asked = useRef(0);
  const words = useRef('');
  const searching = search.trim() !== '';

  const load = useCallback((quiet = false) => {
    const mine = ++asked.current;
    if (!quiet) setState({ kind: 'loading' });
    listDrafts(words.current).then(
      (drafts) => {
        if (mine === asked.current) setState({ kind: 'ready', drafts });
      },
      (problem: unknown) => {
        if (mine === asked.current) setState({ kind: isTurnedOff(problem) ? 'turned_off' : 'failed' });
      },
    );
  }, []);
  // Loaded once, then kept fresh quietly whenever a draft is saved or deleted anywhere on screen.
  useEffect(() => {
    load();
    return onDraftsChanged(() => load(true));
  }, [load]);

  const changeSearch = useCallback(
    (next: string) => {
      setSearch(next);
      words.current = next;
      load(true);
    },
    [load],
  );

  /** Makes a second draft with the same title and text, and opens it. */
  const duplicate = useCallback(
    async (id: string) => {
      setDuplicateFailed(false);
      const copyId = crypto.randomUUID();
      try {
        const original = await readDraft(id);
        const title = original.title ? `Copy of ${original.title}`.slice(0, TITLE_MAX) : '';
        await createDraft({ id: copyId, title, text: original.text });
      } catch {
        setDuplicateFailed(true);
        return;
      }
      announceDraftsChanged();
      router.push(`/drafts/${copyId}`);
    },
    [router],
  );

  const confirmDelete = useCallback(async () => {
    if (!doomed) return;
    setDeleting(true);
    setDeleteFailed(false);
    try {
      await deleteDraft(doomed.id);
    } catch (problem) {
      if (!isNotFound(problem)) {
        setDeleting(false);
        setDeleteFailed(true);
        return;
      }
    }
    forgetBackups(doomed.id);
    setDeleting(false);
    setDoomed(null);
    announceDraftsChanged();
    // The open draft was the one deleted: there is nothing left to show beside the list.
    if (doomed.id === openId) router.push('/');
  }, [doomed, openId, router]);

  const count = state.kind === 'ready' ? state.drafts.length : 0;
  return (
    <>
      <TopBar title="Write">
        <Button asChild>
          <Link href="/drafts/new" aria-keyshortcuts="N">
            New draft
            <kbd aria-hidden="true" className="hidden rounded-sm bg-white/20 px-1.5 font-sans text-[11px] font-normal lg:inline">
              N
            </kbd>
          </Link>
        </Button>
      </TopBar>

      <div className="flex min-h-0 flex-1 gap-3">
        <Section
          aria-label="Your drafts"
          aria-busy={state.kind === 'loading'}
          className={`${draftOpen ? 'hidden lg:flex' : 'flex'} w-full lg:sticky lg:top-3.5 lg:max-h-[calc(100dvh-98px)] lg:w-[320px] lg:shrink-0 lg:self-start`}
        >
          <div className="flex items-center gap-2 border-b p-2.5">
            <div className="relative flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={search}
                aria-label="Search your drafts"
                placeholder="Search your drafts"
                className="h-9 border-transparent bg-muted pl-8 text-[13px] md:text-[13px]"
                onChange={(event) => changeSearch(event.target.value)}
              />
            </div>
          </div>
          {duplicateFailed ? (
            <div className="px-2.5 pt-2.5">
              <Notice tone="not-posted">Builtiz couldn't duplicate this draft. Nothing was changed. Try again.</Notice>
            </div>
          ) : null}
          {state.kind === 'loading' ? (
            <EmptyState role="status">
              <p className="text-muted-foreground">Loading your drafts…</p>
            </EmptyState>
          ) : null}
          {state.kind === 'failed' ? (
            <EmptyState
              role="alert"
              title="Builtiz couldn't load your drafts"
              action={
                <Button variant="secondary" onClick={() => load()}>
                  Try again
                </Button>
              }
            >
              <p>Nothing was changed. Check your connection, then try again.</p>
            </EmptyState>
          ) : null}
          {state.kind === 'turned_off' ? (
            <EmptyState title="Drafts are not turned on here yet">
              <p>This copy of Builtiz can't save drafts yet. Nothing was changed.</p>
            </EmptyState>
          ) : null}
          {state.kind === 'ready' && count === 0 && searching ? (
            <EmptyState
              title="No draft has these words"
              action={
                <Button variant="secondary" onClick={() => changeSearch('')}>
                  Clear search
                </Button>
              }
            >
              <p>Builtiz looked in every title and text.</p>
            </EmptyState>
          ) : null}
          {state.kind === 'ready' && count === 0 && !searching ? (
            <EmptyState title="Your drafts appear here">
              <p>Write your first draft. Builtiz saves it as you type.</p>
            </EmptyState>
          ) : null}
          {state.kind === 'ready' && count > 0 ? (
            <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1.5">
              {state.drafts.map((draft) => (
                <li
                  key={draft.id}
                  className={`group flex items-center rounded-lg pr-1 hover:bg-muted focus-within:bg-muted ${draft.id === openId ? 'bg-muted' : ''}`}
                >
                  <Link
                    href={`/drafts/${draft.id}`}
                    aria-current={draft.id === openId ? 'page' : undefined}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-2.5"
                  >
                    <span className="truncate font-semibold">{draft.title || 'Untitled draft'}</span>
                    <span className="truncate text-ink-secondary">{draft.excerpt || 'No text yet'}</span>
                    <span className="text-xs text-muted-foreground">{`Edited ${timeAgo(draft.updatedAt)}`}</span>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="More for this draft" className="self-start mt-1.5">
                        <Ellipsis aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void duplicate(draft.id)}>Duplicate draft</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setDoomed(draft)}>
                        Delete draft
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>

        <div className={`${draftOpen ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col gap-3`}>{children}</div>
      </div>

      <ConfirmDialog
        open={doomed !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDoomed(null);
            setDeleteFailed(false);
          }
        }}
        title="Delete this draft?"
        description="Builtiz removes it from your drafts. You can't undo this."
        confirmLabel="Delete draft"
        keepLabel="Keep draft"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        problem={deleteFailed ? "Builtiz couldn't delete this draft. Nothing was deleted. Try again." : undefined}
      />
    </>
  );
}
