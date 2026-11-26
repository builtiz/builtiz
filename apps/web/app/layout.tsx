import type { Metadata, Viewport } from 'next';
import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { Toaster } from '../components/ui/sonner';
import './globals.css';

// Served from the app's own address, so no browser calls a font service.
const font = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted' });

export const metadata: Metadata = {
  title: { default: 'Builtiz', template: '%s, Builtiz' },
  description: 'Write a post once. Builtiz shapes it for each network and posts it at your time.',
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
        {/* No focus shortcut (docs/design-system.md): a message is reached with Tab at the end of the page, its Undo
            also with Command or Control with Z, and a post's Undo is in its own "…" menu while the message shows. */}
        <Toaster hotkey={[]} containerAriaLabel="Messages" />
      </body>
    </html>
  );
}
