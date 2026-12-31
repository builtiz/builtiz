'use client';

import { ArrowUpRight, Search, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { menuChoices } from '@/lib/guide-discovery';
import { searchTerm } from '@/lib/assistant-search';
import type { FooterLink } from '@/lib/site-map';
import { BarLink } from './bar-link';
import { SiteMark } from './site-mark';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;
type Group = { title: string; path: string; links: FooterLink[] };
const row = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 py-1 font-medium text-ink-secondary [overflow-wrap:anywhere] hover:bg-accent hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground';

export function MenuDirectory({ groups, mobile = false }: { groups: Group[]; mobile?: boolean }) {
  const path = usePathname() ?? '';
  const [query, setQuery] = useState('');
  const hydrated = useSyncExternalStore(subscribe, ready, pending);
  const input = useRef<HTMLInputElement>(null);
  const limit = mobile ? 4 : 6;
  const searchable = groups.some(group => group.links.length > limit + 1);
  const filtering = Boolean(searchTerm(query));
  const sections = groups.map(({ title, path: href, links }) => {
    const directory = href === '/networks' || href === '/assistants';
    const hub = directory ? links.find(link => link.href === href) : undefined;
    const products = links.filter(link => link !== hub);
    const choices = menuChoices(products, path, query, directory ? limit : products.length);
    return { title, href, hub, choices, total: products.length };
  });
  const count = sections.reduce((sum, group) => sum + group.choices.length, 0);
  useEffect(() => {
    const menu = input.current?.closest('details');
    if (!menu) return;
    const reset = () => { if (!menu.open) setQuery(''); };
    menu.addEventListener('toggle', reset);
    return () => menu.removeEventListener('toggle', reset);
  }, [searchable]);
  const label = mobile ? 'Search networks, assistants and tools'
    : groups[0]?.path === '/assistants' ? 'Search assistants' : 'Search networks';
  return (
    <div className={mobile ? 'col-span-2 grid min-w-0 grid-cols-2 gap-x-2 gap-y-3' : ''}>
      {searchable && (
        <div className={`relative ${mobile ? 'col-span-2' : 'mb-2'} ${hydrated ? '' : 'hidden'}`}>
          <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-ink-secondary" aria-hidden="true" />
          <input ref={input} type="search" aria-label={label} placeholder={mobile ? 'Search guides and tools' : label}
            className="h-11 w-full min-w-0 rounded-xl border border-input-edge/60 bg-background pl-9 pr-10 text-base [&::-webkit-search-cancel-button]:hidden"
            value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" aria-label="Clear search" className="absolute inset-y-0 right-0 grid size-11 place-items-center" onClick={() => { setQuery(''); input.current?.focus(); }}>
            <X aria-hidden="true" className="size-4" />
          </button>}
        </div>
      )}
      <p role="status" className={filtering && !count ? 'col-span-2 px-2 py-3 text-body' : 'sr-only'}>
        {filtering ? count ? `${count} ${count === 1 ? 'result' : 'results'}` : 'No matches. Try another name.' : ''}
      </p>
      {sections.map(({ title, href, hub, choices, total }) => {
        if (filtering && !choices.length && (!hub || count)) return null;
        const wide = !hub || filtering;
        return (
          <div key={href} className={wide ? 'col-span-2 min-w-0' : 'min-w-0'}>
            {mobile && <h2 className="mb-1 px-2 text-title [overflow-wrap:anywhere]">{title}</h2>}
            {hub && <BarLink directory href={href} label={hub.label} className={`${row} mb-1 bg-background font-semibold text-foreground`}>
              <span className="order-last ml-auto inline-flex items-center gap-1 text-xs tabular-nums text-ink-secondary" aria-hidden="true">
                {total > 0 && total}<ArrowUpRight className="size-4 max-sm:hidden" />
              </span>
            </BarLink>}
            <ul className={mobile && wide && !filtering ? 'grid grid-cols-2 gap-x-2' : ''}>
              {choices.map(({ href: url, label: name, mark }) => (
                <li key={url} className="min-w-0">
                  <BarLink directory href={url} label={name} className={row}><SiteMark mark={mark} /></BarLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
