'use client';

import { ArrowLeft, ArrowRight, ChevronRight, Search, Wrench, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { menuChoices } from '@/lib/guide-discovery';
import { searchTerm } from '@/lib/assistant-search';
import type { FooterLink } from '@/lib/site-map';
import { BarLink } from './bar-link';
import { SiteMark } from './site-mark';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;
type Group = { title: string; path: string; links: FooterLink[] };
const row = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 py-1 font-medium [overflow-wrap:anywhere] hover:bg-accent hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground';

function DirectoryLink({ hub }: { hub: FooterLink }) {
  return (
    <BarLink directory href={hub.href} label={hub.label} className={`${row} text-sm font-semibold`}>
      <ArrowRight aria-hidden="true" className="order-last size-4 shrink-0" />
    </BarLink>
  );
}

export function MenuDirectory({ groups, mobile = false, children }: {
  groups: Group[]; mobile?: boolean; children?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const hydrated = useSyncExternalStore(subscribe, ready, pending);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const filtering = Boolean(searchTerm(query));
  const sections = groups.map(({ title, path, links }) => {
    const hub = links.find(link => link.href === path);
    const products = links.filter(link => link !== hub);
    return { title, path, hub, choices: menuChoices(products, query), total: products.length };
  });
  const selected = sections.find(group => category === group.path);
  const landing = mobile && hydrated && !selected && !filtering;
  const scope = mobile ? selected : sections[0];
  const searchable = !scope || scope.total > 8;
  const count = sections.reduce((sum, group) => sum + (!selected || group === selected ? group.choices.length : 0), 0);

  useEffect(() => {
    const menu = root.current?.closest('details');
    if (!menu) return;
    const reset = () => {
      if (menu.open) return;
      opener.current = null;
      setCategory(null);
      setQuery('');
      if (root.current?.parentElement) root.current.parentElement.scrollTop = 0;
    };
    menu.addEventListener('toggle', reset);
    return () => menu.removeEventListener('toggle', reset);
  }, []);

  useEffect(() => {
    if (!opener.current) return;
    if (category) back.current?.focus();
    else {
      opener.current.focus();
      opener.current = null;
    }
  }, [category]);

  const goBack = () => {
    setQuery('');
    setCategory(null);
  };
  const label = mobile && !selected ? 'Search networks, assistants and tools'
    : scope?.path === '/assistants' ? 'Search assistants'
    : scope?.path === '/tools' ? 'Search tools' : 'Search networks';

  return (
    <div ref={root} className="min-w-0 text-lead" onKeyDown={event => {
      if (event.key !== 'Escape' || !selected) return;
      event.preventDefault();
      goBack();
    }}>
      {!selected && children}
      {selected && (
        <div className="sticky -top-3 z-10 mb-2 flex items-center justify-between gap-2 border-b border-border bg-card">
          <button ref={back} type="button" className={row} onClick={goBack}>
            <ArrowLeft aria-hidden="true" className="size-4" /> Back
          </button>
          {selected.hub ? <DirectoryLink hub={selected.hub} /> : <h2 className="px-2 font-semibold">{selected.title}</h2>}
        </div>
      )}
      {searchable && hydrated && (
        <div className={`relative mb-2 ${mobile && !selected ? 'mt-3' : ''}`}>
          <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-ink-secondary" aria-hidden="true" />
          <input ref={input} type="search" aria-label={label} placeholder={mobile && !selected ? 'Search guides and tools' : label}
            className="h-11 w-full min-w-0 rounded-xl border border-input-edge/60 bg-background pl-9 pr-10 text-base [&::-webkit-search-cancel-button]:hidden"
            value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" aria-label="Clear search" className="absolute inset-y-0 right-0 grid size-11 place-items-center" onClick={() => { setQuery(''); input.current?.focus(); }}>
            <X aria-hidden="true" className="size-4" />
          </button>}
        </div>
      )}
      <p role="status" className={filtering && !count ? 'px-2 py-3' : 'sr-only'}>
        {filtering ? count ? `${count} ${count === 1 ? 'result' : 'results'}` : 'No matches. Try another name.' : ''}
      </p>
      {mobile && <div hidden={!landing} className="divide-y divide-border">
        {sections.map(({ title, path, choices }) => (
          <button key={path} type="button" className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-title hover:bg-accent"
            onClick={event => { opener.current = event.currentTarget; setCategory(path); }}>
            {title}
            <span className="ml-auto flex shrink-0 items-center -space-x-1" aria-hidden="true">
              {path === '/tools' ? <Wrench className="mr-1 size-5 text-ink-secondary" /> :
                choices.slice(0, 3).map(link => <span key={link.href} className="grid size-7 place-items-center rounded-full border border-border bg-card"><SiteMark mark={link.mark} /></span>)}
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-secondary" />
          </button>
        ))}
      </div>}
      {sections.map(({ path, title, choices, hub, total }) => (
        <div key={path} hidden={landing || Boolean(selected && selected.path !== path) || (filtering && !choices.length)}>
          {!selected && <div className="mb-1 flex items-center justify-between gap-1 border-b border-border">
            <h2 className="px-2 font-semibold [overflow-wrap:anywhere]">{title}</h2>
            {hub && <DirectoryLink hub={hub} />}
          </div>}
          <ul className={`grid grid-cols-2 gap-x-1 max-[19.5rem]:grid-cols-1 sm:gap-x-3 ${total > 4 && hub ? 'sm:grid-cols-3' : ''}`}>
            {choices.map(({ href, label: name, mark }) => (
              <li key={href} className="min-w-0">
                <BarLink directory href={href} label={name} className={`${row} h-full max-sm:px-1 sm:min-h-12 sm:gap-3`}>
                  {mark && <span className="grid size-5 shrink-0 place-items-center sm:size-6 [&>*]:size-full"><SiteMark mark={mark} /></span>}
                </BarLink>
              </li>
            ))}
          </ul>
          {path === '/networks' && !filtering && <p className="mt-2 border-t border-border px-2 pt-3 text-sm text-ink-secondary">
            X requires a paid plan. See all networks for previews and availability.
          </p>}
        </div>
      ))}
    </div>
  );
}
