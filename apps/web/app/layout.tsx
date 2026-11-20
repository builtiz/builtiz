import type { Metadata, Viewport } from 'next';
import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { SideMenu } from '../components/side-menu';
import { Toaster } from '../components/ui/sonner';
import './globals.css';

// Served from the app's own address, so no browser calls a font service.
const font = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted' });

export const metadata: Metadata = {
  title: { default: 'Builtiz', template: '%s, Builtiz' },
  description: 'The marketing platform for solo builders.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={font.variable}>
      <body>
        <a
          href="#main"
          className="absolute -top-12 left-3 z-10 rounded-lg bg-foreground px-3 py-2 text-card focus:top-3"
        >
          Skip to the page
        </a>
        <div className="flex min-h-dvh flex-col md:flex-row">
          <SideMenu />
          <main id="main" className="flex min-w-0 flex-1 flex-col gap-3 p-3 md:py-3.5 md:pr-4 md:pl-1">
            {children}
          </main>
        </div>
        <Toaster position="bottom-center" duration={10_000} />
      </body>
    </html>
  );
}
