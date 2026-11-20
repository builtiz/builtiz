'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { isTurnedOff, listDrafts, type DraftSummary } from '../lib/drafts';
import { EmptyState } from './empty-state';
import { Section, SectionHeader } from './section';
import { TopBar } from './top-bar';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'turned_off' } | { kind: 'ready'; drafts: DraftSummary[] };

export function DraftsList() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(() => {
    setState({ kind: 'loading' });
    listDrafts().then(
      (drafts) => setState({ kind: 'ready', drafts }),
      (problem: unknown) => setState({ kind: isTurnedOff(problem) ? 'turned_off' : 'failed' }),
    );
  }, []);
  useEffect(load, [load]);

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
              <Button variant="secondary" onClick={load}>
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
              <Button variant="secondary" asChild>
                <Link href="/drafts/new">Write a draft</Link>
              </Button>
            }
          >
            <p>Write your first draft. Builtiz saves it as you type.</p>
          </EmptyState>
        ) : null}
        {state.kind === 'ready' && count > 0 ? (
          <ul className="flex flex-col gap-0.5 p-1.5">
            {state.drafts.map((draft) => (
              <li key={draft.id}>
                <Link
                  href={`/drafts/${draft.id}`}
                  className="flex flex-col gap-0.5 rounded-lg px-3 py-2.5 hover:bg-muted sm:flex-row sm:items-baseline sm:gap-2.5 sm:px-4"
                >
                  <span aria-hidden="true" className="hidden size-2 shrink-0 self-center rounded-full bg-needs-you-mark sm:block" />
                  <span className="max-w-full shrink-0 truncate font-semibold sm:max-w-[45%]">{draft.title || 'Untitled draft'}</span>
                  <span className="min-w-0 truncate text-muted-foreground">{draft.excerpt || 'No text yet'}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </>
  );
}
