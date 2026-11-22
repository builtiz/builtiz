import type { Metadata, Viewport } from 'next';
import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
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
        {children}
        {/* F6, not the library's Alt+T: Option+T types a character on a Mac keyboard (docs/design-system.md, shortcuts). */}
        <Toaster position="bottom-center" duration={10_000} hotkey={["F6"]} containerAriaLabel="Messages" />
      </body>
    </html>
  );
}
