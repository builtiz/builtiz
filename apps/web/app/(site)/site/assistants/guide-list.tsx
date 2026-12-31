'use client';

import { Search } from 'lucide-react';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { matchesAssistant } from '@/lib/assistant-search';
import styles from './assistant-story.module.css';

type Guide = { id: string; name: string; link: ReactNode };
const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

const categories = ['All', 'Chat', 'Work apps', 'Coding'] as const;
type Category = typeof categories[number];

function category(id: string): Category {
  if (['chatgpt', 'claude', 'gemini', 'perplexity', 'mistral-vibe', 'grok'].includes(id)) return 'Chat';
  if (['figma', 'notion'].includes(id)) return 'Work apps';
  if (['codex', 'claude-code', 'vs-code', 'zed', 'grok-build', 'antigravity', 'replit', 'opencode', 'kimi-code', 'qwen-code'].includes(id)) return 'Coding';
  return 'All';
}

export function matchingGuides(guides: Guide[], query: string, filter: Category = 'All') {
  return guides.filter(guide => (filter === 'All' || category(guide.id) === filter) && matchesAssistant(guide, query));
}

/** The server supplies only visible guides. Without scripts every link stays available. */
export function GuideList({ guides }: { guides: Guide[] }) {
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Category>('All');
  const hydrated = useSyncExternalStore(subscribe, ready, pending);
  const searchable = guides.length > 8;
  const matches = matchingGuides(guides, query, filter);
  const filters = categories.filter(key => key === 'All' || guides.some(guide => category(guide.id) === key));
  const reset = () => { setQuery(''); setFilter('All'); search.current?.focus(); };
  return (
    <>
      {searchable && (
        <div className={`flex flex-wrap items-center justify-between gap-2 ${hydrated ? '' : 'invisible'}`}>
          <label className="relative w-full sm:w-72">
            <Search aria-hidden="true" className="pointer-events-none absolute top-3 left-3 size-5 text-ink-secondary" />
            <span className="sr-only">Search assistants</span>
            <input ref={search} type="search" placeholder="Search assistants" value={query}
              onChange={event => { setQuery(event.target.value); setFilter('All'); }}
              className="h-11 w-full rounded-xl border border-input-edge/60 bg-card pr-3 pl-10 text-base" />
          </label>
          {filters.length > 1 && <div role="group" aria-label="Filter by use" className="flex flex-wrap gap-1">
            {filters.map(key => (
              <button key={key} type="button" aria-pressed={filter === key}
                onClick={() => { setQuery(''); setFilter(key); }}
                className="min-h-11 rounded-xl border border-input-edge/40 bg-card px-2 text-body font-semibold hover:border-foreground aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background sm:px-4">
                {key}
              </button>
            ))}
          </div>}
        </div>
      )}
      <p role="status" className={matches.length ? 'sr-only' : 'mt-4 rounded-xl bg-card p-5 text-lead'}>
        {matches.length === 0 ? 'No matching guide. Try the general MCP setup below.' : query || filter !== 'All' ? `${matches.length} ${matches.length === 1 ? 'guide' : 'guides'} found` : ''}
      </p>
      {matches.length > 0 ? (
        <ul className={searchable ? styles.catalog : 'mt-2'}>
          {matches.map(({ id, link }) => <li className="min-w-0" key={id}>{link}</li>)}
        </ul>
      ) : (
        <button type="button" onClick={reset} className="min-h-11 font-semibold underline underline-offset-4">Clear search</button>
      )}
    </>
  );
}
