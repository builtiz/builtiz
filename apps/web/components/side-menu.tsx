'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { listDrafts, onDraftsChanged, type DraftSummary } from '../lib/drafts';

const ITEMS = [
  { href: '/', label: 'Write' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/week', label: 'This week' },
  { href: '/social-accounts', label: 'Social accounts' },
] as const;

/** How many drafts the menu shows. The Write screen lists them all. */
const SHOWN = 8;

/** True when `path` is this menu item's screen or a screen under it. */
function isCurrent(path: string, href: string): boolean {
  if (href === '/') return path === '/' || path.startsWith('/drafts');
  return path === href || path.startsWith(`${href}/`);
}

const link =
  'flex h-9 items-center rounded-lg px-2.5 whitespace-nowrap text-ink-secondary hover:bg-accent hover:text-foreground';

export function SideMenu() {
  const path = usePathname();
  const router = useRouter();
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);

  // N starts a new draft from anywhere, unless the person is typing or a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      router.push('/drafts/new');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router]);

  // The newest drafts sit in the menu, so moving between them is one click. A wide window only.
  useEffect(() => {
    const load = () => {
      listDrafts().then(setDrafts, () => setDrafts([]));
    };
    load();
    return onDraftsChanged(load);
  }, []);

  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 items-center gap-2 overflow-x-auto px-3 pt-2.5 [scrollbar-width:none] md:w-[212px] md:flex-col md:items-stretch md:gap-[18px] md:overflow-visible md:px-3 md:py-[18px]"
    >
      <Link href="/" className="flex items-center gap-[9px] rounded-md px-2 py-1 text-[15px] font-bold">
        <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-md bg-foreground text-[13px] text-card">
          b
        </span>
        Builtiz
      </Link>
      <ul className="flex gap-0.5 md:flex-col">
        {ITEMS.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              data-slot="menu-link"
              aria-current={isCurrent(path, item.href) ? 'page' : undefined}
              className={`${link} aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-card`}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden flex-col gap-0.5 md:flex">
        <h2 className="px-2.5 pb-1.5 text-xs font-semibold text-muted-foreground">Drafts</h2>
        <ul className="flex flex-col gap-0.5">
          {drafts.slice(0, SHOWN).map((draft) => {
            const open = path === `/drafts/${draft.id}`;
            return (
              <li key={draft.id}>
                <Link
                  href={`/drafts/${draft.id}`}
                  aria-current={open ? 'page' : undefined}
                  className={`${link} h-[34px] gap-2 aria-[current=page]:bg-accent aria-[current=page]:text-foreground`}
                >
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-needs-you-mark" />
                  <span className="truncate">{draft.title || draft.excerpt || 'Untitled draft'}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href="/drafts/new" aria-keyshortcuts="N" className={`${link} h-[34px] gap-2`}>
          <Plus aria-hidden="true" className="size-3.5" />
          New draft
          <kbd aria-hidden="true" className="ml-auto rounded-sm bg-accent px-1.5 font-sans text-[11px] text-muted-foreground">
            N
          </kbd>
        </Link>
      </div>
    </nav>
  );
}
