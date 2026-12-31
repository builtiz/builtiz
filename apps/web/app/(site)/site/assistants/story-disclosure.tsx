'use client';

import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import styles from './assistant-story.module.css';

/** Keep the shorter phone view and reveal a section when a link lands inside it. */
export function StoryDisclosure({ title, summary, id, children }: { title: string; summary?: string; id?: string; children: ReactNode }) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = panel.current;
    if (!details) return;
    const desktop = window.matchMedia('(min-width: 49rem)');
    function targetInPanel() {
      const hash = window.location.hash.slice(1);
      const target = document.getElementById(hash);
      return target && details?.contains(target) ? target : null;
    }
    function revealFragment() {
      const target = targetInPanel();
      if (!target || !details || details.open) return;
      details.open = true;
      requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    }
    function applyLayout() {
      if (!details) return;
      const target = targetInPanel();
      details.toggleAttribute('data-desktop', desktop.matches);
      details.open = desktop.matches || !!target;
    }
    const target = targetInPanel();
    applyLayout();
    // A client navigation may have attempted to scroll while the details element was closed.
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    desktop.addEventListener('change', applyLayout);
    window.addEventListener('hashchange', revealFragment);
    window.addEventListener('popstate', revealFragment);
    return () => {
      desktop.removeEventListener('change', applyLayout);
      window.removeEventListener('hashchange', revealFragment);
      window.removeEventListener('popstate', revealFragment);
    };
  }, []);
  return (
    <details ref={panel} className={styles.disclosure}>
      <summary className={styles.disclosureSummary}>
        <span><strong>{title}</strong>{summary ? <small>{summary}</small> : null}</span>
        <ChevronDown aria-hidden="true" className={styles.disclosureIcon} />
      </summary>
      {id ? <div id={id}>{children}</div> : children}
    </details>
  );
}
