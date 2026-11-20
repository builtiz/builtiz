import type { ReactNode } from 'react';

/** The white bar at the top of every screen: its title, an optional state, and its actions. */
export function TopBar({ title, state, children }: { title: ReactNode; state?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl bg-card px-[18px] py-2.5 shadow-card">
      <div className="flex min-w-0 items-center gap-2.5">
        <h1 className="text-[17px] font-bold tracking-[-0.01em] [overflow-wrap:anywhere]">{title}</h1>
        {state}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{children}</div> : null}
    </header>
  );
}
