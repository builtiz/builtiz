import { BarLink } from './bar-link';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { CONTACT_EMAIL, PUBLISHED_RELEASE } from '@/lib/site-claims';
import { footerGroups } from '@/lib/site-map';

/** Product navigation stays in the sticky header. Keep support and policies easy to find here. */
export function SiteFooter() {
  const groups = footerGroups();
  const support = groups.find(({ title }) => title === 'Support')?.links ?? [];
  const policies = groups.find(({ title }) => title === 'Legal')?.links ?? [];
  const linkClass = 'inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline';

  return (
    <footer className="mx-auto w-full max-w-site px-4 pb-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-input-edge/30 py-6">
        <Link href="/" aria-label="Return to Builtiz" className="inline-flex min-h-11 items-center"><BrandMark className="h-6" /></Link>
        <div className="flex flex-wrap items-center gap-x-5 text-lead font-semibold">
          <Link className={linkClass} href="/tour">Product tour</Link>
          <Link className={linkClass} href="/compare">Compare tools</Link>
          <Link className={linkClass} href="/use-cases">Post examples</Link>
          <BarLink className={linkClass} href="/#write" label="Try the editor" />
          {PUBLISHED_RELEASE ? (
            <>
              <Link className={linkClass} href="/docs">Docs</Link>
              <Link className={linkClass} href="/changelog">Changelog</Link>
            </>
          ) : null}
        </div>
      </div>
      <nav aria-label="Footer" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-input-edge/40 pt-4 text-body text-ink-secondary">
        <a href={`mailto:${CONTACT_EMAIL}`} className={`${linkClass} font-semibold`}>{CONTACT_EMAIL}</a>
        <ul className="flex flex-wrap gap-x-5">
          {[...support, ...policies].map(({ href, label }) => (
            <li key={href}><Link href={href} className={linkClass}>{label}</Link></li>
          ))}
        </ul>
      </nav>
      {PUBLISHED_RELEASE ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-body text-ink-secondary">
          Builtiz is open source under the AGPL-3.0 license.
          <Link className={`${linkClass} font-semibold underline`} href="/docs/self-host">Run your own copy</Link>
        </p>
      ) : null}
    </footer>
  );
}
