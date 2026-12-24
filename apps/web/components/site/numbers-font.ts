import { IBM_Plex_Mono } from 'next/font/google';

/**
 * IBM Plex Mono for the site's numbers (`[data-numbers]`, app/globals.css), in the one weight they use. Only the home
 * page draws numbers (the demo's count and the load test's line), after the visitor engages with the editor. Keep the face
 * available there without preloading its 10 KB Latin file on the assistant-first screen (measured 22 Dec 2026).
 */
export const numbersFont = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400'],
  display: 'swap',
  preload: false,
  variable: '--font-plex-mono',
});
