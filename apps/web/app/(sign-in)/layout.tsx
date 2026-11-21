import type { ReactNode } from 'react';

/** The sign-in screens: one narrow card in the middle of the canvas, with the name above it. */
export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center px-4 pt-[12dvh] pb-10">
      <p className="mb-6 flex items-center gap-[9px] text-lead font-bold">
        <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-md bg-foreground text-body text-card">
          b
        </span>
        Builtiz
      </p>
      <div className="w-full max-w-card">{children}</div>
    </main>
  );
}
