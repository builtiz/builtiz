'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { isTurnedOff, listDrafts, type DraftSummary } from '../lib/drafts';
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
      <TopBar title="Write" state={count > 0 ? <span className="muted">{count === 1 ? '1 draft' : `${count} drafts`}</span> : null}>
        <Link href="/drafts/new" className="button button-main">
          New draft
        </Link>
      </TopBar>
      <section className="card" aria-label="Your drafts" aria-busy={state.kind === 'loading'}>
        <div className="card-head">
          <h2>Your drafts</h2>
        </div>
        {state.kind === 'loading' ? (
          <div className="empty" role="status">
            <p className="muted">Loading your drafts…</p>
          </div>
        ) : null}
        {state.kind === 'failed' ? (
          <div className="empty" role="alert">
            <h2>Builtiz couldn't load your drafts</h2>
            <p className="secondary">Nothing was changed. Check your connection, then try again.</p>
            <button type="button" className="button" onClick={load}>
              Try again
            </button>
          </div>
        ) : null}
        {state.kind === 'turned_off' ? (
          <div className="empty">
            <h2>Drafts are not turned on here yet</h2>
            <p className="secondary">This copy of Builtiz can't save drafts yet. Nothing was changed.</p>
          </div>
        ) : null}
        {state.kind === 'ready' && count === 0 ? (
          <div className="empty">
            <h2>Your drafts appear here</h2>
            <p className="secondary">Write your first draft. Builtiz saves it as you type.</p>
            <Link href="/drafts/new" className="button">
              Write a draft
            </Link>
          </div>
        ) : null}
        {state.kind === 'ready' && count > 0 ? (
          <ul className="draft-list">
            {state.drafts.map((draft) => (
              <li key={draft.id}>
                <Link href={`/drafts/${draft.id}`} className="draft-row">
                  <span className="draft-dot" aria-hidden="true" />
                  <span className="draft-row-title">{draft.title || 'Untitled draft'}</span>
                  <span className="draft-row-excerpt">{draft.excerpt || 'No text yet'}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </>
  );
}
