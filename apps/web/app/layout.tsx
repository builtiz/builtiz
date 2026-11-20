import type { Metadata, Viewport } from 'next';
import { Schibsted_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { SideMenu } from '../components/side-menu';
import './globals.css';

// Served from the app's own address, so no browser calls a font service.
const font = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', fallback: ['system-ui', 'sans-serif'] });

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
    <html lang="en">
      <body className={font.className}>
        <a className="skip-link" href="#main">
          Skip to the page
        </a>
        <div className="frame">
          <SideMenu />
          <main id="main" className="page">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
