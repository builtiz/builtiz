import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

/** The public site's not-found: a heading, one sentence and the way home, inside the site's bar and footer. */
export default function SiteNotFound() {
  return (
    <section aria-labelledby="not-found" className="py-16 sm:py-section">
      <h1 id="not-found" className="text-display font-bold sm:text-heading">
        Builtiz has no page at this address
      </h1>
      <p className="mt-3 max-w-column text-title text-ink-secondary">The address may have a typing mistake, or the page was moved.</p>
      <Button variant="secondary" className="mt-6" asChild>
        <Link href="/">Go to the home page</Link>
      </Button>
    </section>
  );
}
