import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { appFontLazy, displayLazy } from './app-font';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Builtiz', template: '%s, Builtiz' },
  description: 'Write a post once. Builtiz shows how it fits each network and posts it at the time you choose.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${appFontLazy.variable} ${displayLazy.variable}`}>
      <body>
        <a
          href="#main"
          className="absolute -top-12 left-3 z-50 rounded-lg bg-foreground px-3 py-2 text-card focus:top-3"
        >
          Skip to the page
        </a>
        {children}
      </body>
    </html>
  );
}
