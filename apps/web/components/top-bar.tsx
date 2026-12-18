import type { ReactNode } from 'react';
import { WorkspaceArt, type WorkspaceArtName } from './workspace-art';

/** Match the measure of the content below. At narrow widths actions take priority over the illustration. */
export function TopBar({ title, illustration, wide = false, state, children }: {
  title: ReactNode;
  wide?: boolean;
  illustration?: Exclude<WorkspaceArtName, 'write'>;
  state?: ReactNode;
  children?: ReactNode;
}) {
  const width = illustration === 'analytics' ? '' : wide ? 'max-w-column xl:max-w-accounts' : 'max-w-column';
  return (
    <header className={`workspace-paper flex min-h-16 w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-4 py-2 shadow-card sm:px-[22px] ${width}`}>
      <div className="mr-auto flex min-w-0 items-center gap-2.5">
        <h1 className="workspace-title text-display leading-tight [overflow-wrap:anywhere]">{title}</h1>
        {state}
      </div>
      {illustration ? <WorkspaceArt name={illustration} className={`pointer-events-none h-12 shrink-0 ${children ? 'hidden sm:block' : 'max-sm:h-10'}`} /> : null}
      {children ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-card">{children}</div> : null}
    </header>
  );
}
