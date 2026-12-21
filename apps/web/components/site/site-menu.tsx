'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { Menu, X } from 'lucide-react';

/** Native disclosure keeps every destination available before hydration and without JavaScript. */
export function SiteMenu({ children }: { children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  const previous = useRef(path);

  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    // A visitor may have opened the server-rendered disclosure while scripts were loading.
    if (previous.current !== path) element.open = false;
    previous.current = path;
    const outside = (event: Event) => {
      if (element.open && !element.contains(event.target as Node)) element.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (element.open && event.key === 'Escape') {
        element.open = false;
        element.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [path]);

  return (
    <details ref={menu} className="group/menu">
      <summary className="flex h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-lg font-medium text-ink-secondary hover:bg-accent hover:text-foreground group-open/menu:bg-card group-open/menu:text-foreground lg:px-3 [&::-webkit-details-marker]:hidden">
        <Menu aria-hidden="true" className="size-5 group-open/menu:hidden" />
        <X aria-hidden="true" className="hidden size-5 group-open/menu:block" />
        <span className="max-lg:sr-only">Menu</span>
      </summary>
      <div
        className="absolute inset-x-2 top-full mx-auto max-h-[calc(100dvh-5.5rem)] max-w-[45rem] overflow-y-auto overscroll-contain rounded-2xl bg-card p-3 shadow-message ring-1 ring-foreground/10 sm:inset-x-4 sm:p-5"
        onClick={(event) => {
          // Also close when the visitor chooses the current page.
          if ((event.target as Element).closest('a') && menu.current) menu.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}
