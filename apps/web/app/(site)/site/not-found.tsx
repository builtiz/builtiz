import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { LEAD, ON_CANVAS } from '@/components/site/site-pieces';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

/**
 * The public site's not-found: a heading, one sentence and the way home, inside the site's bar and footer. It opens
 * as every other page does (the same space under the bar, the same `h1` size), and its one button sits on the canvas.
 */
export default function SiteNotFound() {
  return (
    <section aria-labelledby="not-found" className="pt-8 pb-20 sm:pt-12 lg:pb-28">
      <h1 id="not-found" className="text-hero-phone sm:text-hero">
        Builtiz has no page here
      </h1>
      <p className={`mt-5 max-w-[36rem] ${LEAD}`}>Check the address, or start from the home page.</p>
      <Button variant="outline" className={`mt-6 ${ON_CANVAS}`} asChild>
        <Link href="/">Home page</Link>
      </Button>
    </section>
  );
}
