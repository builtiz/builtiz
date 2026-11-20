import type { ReactNode } from 'react';

/** The white bar at the top of every screen: its title, an optional state, and its actions. */
export function TopBar({ title, state, children }: { title: ReactNode; state?: ReactNode; children?: ReactNode }) {
  return (
    <header className="top-bar">
      <div className="top-bar-title">
        <h1>{title}</h1>
        {state}
      </div>
      {children ? <div className="top-bar-actions">{children}</div> : null}
    </header>
  );
}
