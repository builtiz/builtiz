import type { ReactNode } from 'react';
import { AppToaster } from '@/components/app-toaster';
import { BrandMark } from '@/components/brand-mark';

/** The sign-in screens: one narrow card in the middle of the canvas, with the name above it. */
export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center px-4 pt-[12dvh] pb-10">
      <p className="mb-6">
        <BrandMark />
      </p>
      <div className="w-full max-w-card">{children}</div>
      <AppToaster />
    </main>
  );
}
