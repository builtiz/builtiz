'use client';

import { Ellipsis, Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  announceDraftsChanged,
  createDraft,
  deleteDraft,
  forgetBackups,
  isNotFound,
  isTurnedOff,
  listDrafts,
  readDraft,
  TITLE_MAX,
  timeAgo,
  type DraftSummary,
} from '../lib/drafts';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { Section, SectionHeader } from './section';
import { TopBar } from './top-bar';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'turned_off' } | { kind: 'ready'; drafts: DraftSummary[] };

export function DraftsList() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  /** The draft the person asked to delete, while the question is open. */
  const [doomed, setDoomed] = useState<DraftSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);

  const [search, setSearch] = useState('');
  const [duplicateFailed, setDuplicateFailed] = useState(false);
  /** The newest request wins: an older answer that arrives late is ignored. */
  const asked = useRef(0);
  const searching = search.trim() !== '';

  const load = useCallback((quiet = false, words = '') => {
    const mine = ++asked.current;
    if (!quiet) setState({ kind: 'loading' });
    listDrafts(words).then(
      (drafts) => {
        if (mine === asked.current) setState({ kind: 'ready', drafts });
      },
      (problem: unknown) => {
        if (mine === asked.current) setState({ kind: isTurnedOff(problem) ? 'turned_off' : 'failed' });
      },
    );
  }, []);
  useEffect(() => load(), [load]);

  const changeSearch = useCallback(
    (words: string) => {
      setSearch(words);
      load(true, words);
    },
    [load],
  );

  /** Makes a second draft with the same title and text. */
  const duplicate = useCallback(
    async (id: string) => {
      setDuplicateFailed(false);
      try {
        const original = await readDraft(id);
        const title = original.title ? `Copy of ${original.title}`.slice(0, TITLE_MAX) : '';
        await createDraft({ id: crypto.randomUUID(), title, text: original.text });
      } catch {
        setDuplicateFailed(true);
        return;
      }
      announceDraftsChanged();
      load(true, search);
    },
    [load, search],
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
    load(true, search);
  }, [doomed, load, search]);

  const count = state.kind === 'ready' ? state.drafts.length : 0;
  return (
    <>
      <TopBar title="Write" state={count > 0 && !searching ? <span className="text-muted-foreground">{count === 1 ? '1 draft' : `${count} drafts`}</span> : null}>
        <Button asChild>
          <Link href="/drafts/new">New draft</Link>
        </Button>
      </TopBar>
      <Section aria-label="Your drafts" aria-busy={state.kind === 'loading'}>
        <SectionHeader title="Your drafts">
          {state.kind === 'ready' && (count > 0 || searching) ? (
            <div className="relative w-full max-w-60">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={search}
                aria-label="Search your drafts"
                placeholder="Search your drafts"
                className="h-8 pl-8 text-[13px] md:text-[13px]"
                onChange={(event) => changeSearch(event.target.value)}
              />
            </div>
          ) : null}
        </SectionHeader>
        {duplicateFailed ? (
          <div className="px-3 pt-3">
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
              <Button variant="secondary" onClick={() => load(false, search)}>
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
          <EmptyState
            title="Your drafts appear here"
            action={
              <Button asChild>
                <Link href="/drafts/new">Write a draft</Link>
              </Button>
            }
          >
            <p>Write your first draft. Builtiz saves it as you type.</p>
          </EmptyState>
        ) : null}
        {state.kind === 'ready' && count > 0 ? (
          <ul className="flex flex-col p-1.5">
            {state.drafts.map((draft) => (
              <li key={draft.id} className="group flex items-center gap-1 rounded-lg pr-1.5 hover:bg-muted focus-within:bg-muted">
                <Link href={`/drafts/${draft.id}`} className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-3 py-3 sm:px-4">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-semibold">{draft.title || 'Untitled draft'}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{`Edited ${timeAgo(draft.updatedAt)}`}</span>
                  </span>
                  <span className="truncate text-ink-secondary">{draft.excerpt || 'No text yet'}</span>
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="More for this draft">
                      <Ellipsis aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href={`/drafts/${draft.id}`}>Open draft</Link>
                    </DropdownMenuItem>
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
