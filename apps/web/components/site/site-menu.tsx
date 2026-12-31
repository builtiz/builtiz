'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { currentPlace } from '@/lib/site-bar';
import { cn } from '@/lib/utils';

const OPEN_DELAY_MS = 140;
const CLOSE_DELAY_MS = 240;

function hoverPointer(event: PointerEvent<HTMLElement>) {
  return event.pointerType === 'mouse' && window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;
}

function linkHasFocus(menu: HTMLDetailsElement) {
  const panel = menu.querySelector(':scope > div');
  return panel?.contains(document.activeElement);
}

/** Native disclosure keeps every destination available before hydration and without JavaScript. */
export function SiteMenu({ children, group }: { children: ReactNode; group?: { title: string; path: string } }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openedByHover = useRef(false);
  const path = usePathname();
  const previous = useRef(path);
  const current = group && (currentPlace(path, group.path) || (group.path === '/tour' && ['/compare', '/use-cases', '/docs', '/changelog'].some((place) => currentPlace(path, place))));

  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    // A visitor may have opened the server-rendered disclosure while scripts were loading.
    if (previous.current !== path) element.open = false;
    previous.current = path;
    const outside = (event: Event) => {
      if (element.contains(event.target as Node)) return;
      clearTimeout(hoverTimer.current);
      if (element.open) element.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      clearTimeout(hoverTimer.current);
      if (!element.open) return;
      const restoreFocus = element.contains(document.activeElement);
      element.open = false;
      if (restoreFocus) element.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      clearTimeout(hoverTimer.current);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [path]);

  const enter = (event: PointerEvent<HTMLDetailsElement>) => {
    if (!group || !hoverPointer(event)) return;
    clearTimeout(hoverTimer.current);
    const element = event.currentTarget;
    if (element.open) return;

    hoverTimer.current = setTimeout(() => {
      if (element.open) return;
      const focusedMenu = document.activeElement?.closest<HTMLDetailsElement>('details[name="site-route"][open]');
      // Moving a mouse over the bar shouldn't take an open menu away from someone using its links.
      if (focusedMenu && focusedMenu !== element && linkHasFocus(focusedMenu)) return;
      openedByHover.current = true;
      element.open = true;
    }, OPEN_DELAY_MS);
  };

  const leave = (event: PointerEvent<HTMLDetailsElement>) => {
    if (!group || !hoverPointer(event)) return;
    clearTimeout(hoverTimer.current);
    const element = event.currentTarget;
    if (!openedByHover.current) return;
    // The trigger and panel have a small gap. Give the pointer time to reach the panel.
    hoverTimer.current = setTimeout(() => {
      if (!linkHasFocus(element)) element.open = false;
    }, CLOSE_DELAY_MS);
  };

  return (
    <details
      name="site-route"
      ref={menu}
      className="group/menu"
      onPointerEnter={enter}
      onPointerLeave={leave}
      onToggle={(event) => {
        if (!event.currentTarget.open) openedByHover.current = false;
      }}
    >
      <summary
        className="flex h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-lg font-medium text-ink-secondary hover:bg-accent hover:text-foreground group-open/menu:bg-card group-open/menu:text-foreground lg:px-3 [&::-webkit-details-marker]:hidden"
        onClick={(event) => {
          clearTimeout(hoverTimer.current);
          if (!openedByHover.current || !menu.current?.open || event.detail === 0) return;
          // A click after opening on hover keeps the panel visible. The next click can close it.
          event.preventDefault();
          openedByHover.current = false;
        }}
      >
        {group ? (
          <>
            <span className={current ? 'font-semibold text-foreground underline decoration-2 underline-offset-4' : undefined}>
              {group.title}
            </span>
            <ChevronDown className="size-4 group-open/menu:rotate-180" aria-hidden="true" />
          </>
        ) : (
          <>
            <Menu aria-hidden="true" className="size-5 group-open/menu:hidden" />
            <X aria-hidden="true" className="hidden size-5 group-open/menu:block" />
            <span className="sr-only">Menu</span>
          </>
        )}
      </summary>
      <div
        className={cn(
          'absolute top-full max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-card p-3 shadow-message ring-1 ring-foreground/10',
          !group ? 'inset-x-2 mx-auto max-w-[40rem]'
            : group.path === '/assistants' || group.path === '/networks'
              ? 'inset-x-0 mx-auto w-[42rem] max-w-[calc(100%-2rem)]'
              : 'right-0 mt-1 w-[17rem]',
        )}
        onClick={(event) => {
          // Also close when the visitor chooses the current page.
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (event.target instanceof Element && event.target.closest('a') && menu.current) {
            menu.current.open = false;
            menu.current.querySelector('summary')?.focus();
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
