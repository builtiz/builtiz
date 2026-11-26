import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

/**
 * Every address on the site host that is not a public page lands here (proxy.ts reads it inside `/site`), so it
 * gets the site's own not-found, in the site's frame, with a 404.
 */
export default function NoSitePage(): never {
  notFound();
}
