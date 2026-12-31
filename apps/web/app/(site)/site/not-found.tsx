import { siteMap } from '@/lib/site-map';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ReferenceHeader } from '@/components/site/reference-header';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

export default function SiteNotFound() {
  return (
    <section aria-labelledby="not-found">
      <ReferenceHeader art="puffin" titleId="not-found" title="Builtiz has no page here">
        <p className="text-title leading-7 text-ink-secondary">Check the address, or start from the home page.</p>
        <div className="mt-6 flex flex-wrap items-center gap-5">
          <Button variant="outline" className="min-h-11 bg-card" asChild>
            <Link href="/">Home page</Link>
          </Button>
          <Link href="/support" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Get support</Link>
        </div>
      </ReferenceHeader>
      <nav aria-label="Popular destinations" className="mx-auto mt-8 flex w-[90%] max-w-6xl flex-wrap gap-x-7 gap-y-1">
        {Object.entries({ '/networks': 'Find a network', '/assistants': 'Set up an assistant', '/tour': 'Take the tour', '/pricing': 'Compare plans' })
          .filter(([path]) => siteMap().some(({ href }) => href === path)).map(([href, label]) => (
          <Link key={href} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href={href}>
            {label} <span aria-hidden="true" className="ml-2">→</span>
          </Link>
        ))}
      </nav>
    </section>
  );
}
