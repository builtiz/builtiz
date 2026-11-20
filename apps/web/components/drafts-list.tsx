'use client';

import { Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  announceDraftsChanged,
  deleteDraft,
  isNotFound,
  isTurnedOff,
  listDrafts,
  timeAgo,
  type DraftSummary,
} from '../lib/drafts';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { Section, SectionHeader } from './section';
import { TopBar } from './top-bar';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'turned_off' } | { kind: 'ready'; drafts: DraftSummary[] };

export function DraftsList() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  /** The draft the person asked to delete, while the question is open. */
  const [doomed, setDoomed] = useState<DraftSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);

  const load = useCallback((quiet = false) => {
    if (!quiet) setState({ kind: 'loading' });
    listDrafts().then(
      (drafts) => setState({ kind: 'ready', drafts }),
      (problem: unknown) => setState({ kind: isTurnedOff(problem) ? 'turned_off' : 'failed' }),
    );
  }, []);
  useEffect(() => load(), [load]);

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
    try {
      window.localStorage.removeItem(`builtiz:draft:${doomed.id}`);
    } catch {
      // Nothing kept for it.
    }
    setDeleting(false);
    setDoomed(null);
    announceDraftsChanged();
    load(true);
  }, [doomed, load]);

  const count = state.kind === 'ready' ? state.drafts.length : 0;
  return (
    <>
      <TopBar title="Write" state={count > 0 ? <span className="text-muted-foreground">{count === 1 ? '1 draft' : `${count} drafts`}</span> : null}>
        <Button asChild>
          <Link href="/drafts/new">New draft</Link>
        </Button>
      </TopBar>
      <Section aria-label="Your drafts" aria-busy={state.kind === 'loading'}>
        <SectionHeader title="Your drafts" />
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
        {state.kind === 'ready' && count === 0 ? (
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
