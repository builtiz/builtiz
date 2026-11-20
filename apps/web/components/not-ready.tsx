import Link from 'next/link';
import type { ReactNode } from 'react';
import { TopBar } from './top-bar';

/** A screen that is in the menu but not built yet. It says so, and offers what does work. */
export function NotReady({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <TopBar title={title} />
      <section className="card" aria-label={title}>
        <div className="empty">
          <h2>This screen is not ready yet</h2>
          <p className="secondary">{children}</p>
          <p className="secondary">You can write and save drafts today.</p>
          <Link href="/" className="button">
            Go to Write
          </Link>
        </div>
      </section>
    </>
  );
}
