'use client';

import { Search } from 'lucide-react';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { H2_REFERENCE } from '@/components/site/site-pieces';

type Guide = { id: string; name: string; link: ReactNode };
const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

// Treat "Chat GPT" and "ChatGPT", or "VS-Code" and "VS Code", as the same name.
function normalized(text: string) {
  return text.toLowerCase().replace(/[\s-]+/g, '');
}

export function matchingGuides(guides: Guide[], query: string) {
  const term = normalized(query);
  return term ? guides.filter(({ name }) => normalized(name).includes(term)) : guides;
}

/** The server supplies only public links. All guides remain reachable without JavaScript. */
export function GuideList({ guides }: { guides: Guide[] }) {
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const hydrated = useSyncExternalStore(subscribe, ready, pending);
  const searchable = guides.length > 8;
  const matches = matchingGuides(guides, query);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="setup" className={H2_REFERENCE}>Choose your assistant</h2>
        {searchable ? (
          <label className={hydrated ? 'relative w-full sm:w-72' : 'invisible relative w-full sm:w-72'}>
            <Search aria-hidden="true" className="pointer-events-none absolute top-3 left-3 size-5 text-ink-secondary" />
            <span className="sr-only">Search assistants</span>
            <input
              ref={search}
              type="search"
              placeholder="Search assistants"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-11 w-full rounded-xl border border-input-edge/60 bg-card pr-3 pl-10 text-lead placeholder:text-ink-secondary"
            />
          </label>
        ) : null}
      </div>
      <p role="status" className={matches.length ? 'sr-only' : 'mt-4 rounded-xl bg-card p-5 text-lead'}>
        {matches.length === 0 ? 'No matching guides. Try another name.' : query ? `${matches.length} ${matches.length === 1 ? 'guide' : 'guides'} found` : ''}
      </p>
      {matches.length > 0 ? (
        <ul className="mt-4 grid gap-3 min-[23rem]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {matches.map(({ id, link }) => <li className="min-w-0" key={id}>{link}</li>)}
        </ul>
      ) : (
        <button type="button" onClick={() => { setQuery(''); search.current?.focus(); }} className="min-h-11 font-semibold underline underline-offset-4">Clear search</button>
      )}
    </>
  );
}
