import { Suspense, type ReactNode } from 'react';
import { SessionGate } from '@/components/session-gate';
import { SideMenu } from '@/components/side-menu';

/** The frame of every place in the app: the menu, and the place beside it. The sign-in screens have no menu. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionGate>
      <div className="flex min-h-dvh flex-col md:flex-row">
        {/* The menu reads the address, which is known only in the browser. */}
        <Suspense>
          <SideMenu />
        </Suspense>
        <main id="main" className="flex min-w-0 flex-1 flex-col gap-3 p-3 md:py-3.5 md:pr-4 md:pl-1">
          {children}
        </main>
      </div>
    </SessionGate>
  );
}
