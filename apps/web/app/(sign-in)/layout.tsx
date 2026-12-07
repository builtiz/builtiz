import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { AppToaster } from '@/components/app-toaster';
import { BrandMark } from '@/components/brand-mark';
import { ErrorReports } from '@/components/error-reports';

/** The app's font, preloaded on these screens (app/app-font.ts says why the root layout does not). */
const appFont = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted' });

/** The sign-in screens: one narrow card in the middle of the canvas, with the name above it. */
export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className={`${appFont.variable} flex min-h-dvh flex-col items-center px-4 pt-[12dvh] pb-10`}>
      {/* Errors on these screens go to Sentry when the build has its address; the public pages never load it. */}
      <ErrorReports />
      <p className="mb-6">
        <BrandMark />
      </p>
      <div className="w-full max-w-card">{children}</div>
      <AppToaster />
    </main>
  );
}
