import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

/** The public site's not-found: a heading, one sentence and the way home, inside the site's bar and footer. */
export default function SiteNotFound() {
  return (
    <section aria-labelledby="not-found" className="py-16 sm:py-section">
      <h1 id="not-found" className="text-display font-bold sm:text-heading">
        Builtiz has no page here
      </h1>
      <p className="mt-3 max-w-column text-title leading-7 text-ink-secondary">Check the address, or start from the home page.</p>
      <Button variant="outline" className="mt-6" asChild>
        <Link href="/">Home page</Link>
      </Button>
    </section>
  );
}
