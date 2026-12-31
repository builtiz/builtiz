'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import styles from './assistant-story.module.css';

/** Client-side navigation can arrive after the browser's native fragment reveal. */
export function ExtraExamplePanel({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const reveal = () => {
      if (!panel.current || !['#first-draft-title', '#draft-topics'].includes(location.hash)) return;
      const target = document.getElementById(location.hash.slice(1));
      if (!target || !panel.current.contains(target)) return;
      panel.current.open = true;
      target.scrollIntoView({ block: 'start' });
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);
  return (
    <details ref={panel} className={styles.more}>
      <summary>Try a second example with two audiences</summary>
      {children}
    </details>
  );
}
