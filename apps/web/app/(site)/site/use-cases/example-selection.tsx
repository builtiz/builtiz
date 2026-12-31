'use client';

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import styles from './use-cases.module.css';

const ids = ['launch', 'community', 'event', 'newsletter', 'shop-hours', 'disruption'] as const;
type Example = (typeof ids)[number];

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
  };
}

function selectedExample(): Example {
  return ids.find(id => window.location.hash === `#${id}`) ?? 'launch';
}

/**
 * Native fragment navigation also works without scripts. On client-side Next navigation,
 * history.pushState does not update CSS :target, so mirror the active fragment once mounted.
 */
export function ExampleSelection({ children }: { children: ReactNode }) {
  const selected = useSyncExternalStore<Example | undefined>(subscribe, selectedExample, () => undefined);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selected || window.location.hash !== `#${selected}`) return;
    const section = content.current?.querySelector<HTMLElement>(`#${selected}`);
    if (!section) return;
    const { top } = section.getBoundingClientRect();
    // Next can attempt the fragment jump before a previously hidden example is displayed.
    if (top < 0 || top >= window.innerHeight - 100) section.scrollIntoView({ block: 'start' });
  }, [selected]);

  return <div className={styles.selection} data-selected={selected} ref={content}>{children}</div>;
}
