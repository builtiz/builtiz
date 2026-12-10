import Link from 'next/link';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { CONTACT_EMAIL, FEATURES, SITE_PAGES } from '@/lib/site-claims';
import { footerAssistantLinks } from '@/lib/site-assistants';
import { NETWORKS_HREF, networkPages } from '@/lib/site-networks';

/**
 * The foot of every public page: one white card with a column per group, each under its own heading. A column
 * shows only links to pages that exist; Networks, Free tools and Legal are not drawn while they have none. Builtiz
 * always holds Sign in. Networks lists the list of networks, then each network page, in the site's order
 * (lib/site-networks.ts); AI assistants, the same for each shown assistant (Register 10 Dec, 6). Each network's and
 * assistant's link starts with its mark, 16 px (10 Dec, 8); "All networks" and "All assistants" have none and sit flush
 * with the heading.
 */
export function SiteFooter({ signInHref }: { signInHref: string }) {
  const builtiz = SITE_PAGES.filter((page) => page.group === 'builtiz');
  const legal = SITE_PAGES.filter((page) => page.group === 'legal');
  const tools = SITE_PAGES.filter((page) => page.group === 'tools');
  const networks = networkPages();
  // Only once an assistant is shown: until then /assistants answers not-found (lib/site-assistants.ts).
  const assistants = footerAssistantLinks();
  const linkClass = 'inline-flex min-h-11 items-center gap-2 rounded-sm text-ink-secondary underline-offset-4 hover:text-foreground hover:underline sm:min-h-8 pointer-coarse:min-h-11';

  return (
    <footer className="mx-auto w-full max-w-site px-4 pb-10 sm:px-6">
      <div className="rounded-2xl bg-card px-6 py-8 shadow-card sm:px-8">
        <nav aria-label="Footer" className="flex flex-col gap-8 sm:flex-row sm:flex-wrap sm:gap-x-16 sm:gap-y-8 lg:gap-x-24">
          <FooterColumn title="Builtiz">
            {builtiz.map((page) => (
              <li key={page.href}>
                <Link href={page.href} className={linkClass}>
                  {page.label}
                </Link>
              </li>
            ))}
            <li>
              {/* Another host: a plain link. The bar on a phone gives its room to the trial button later, so it stays here. */}
              <a href={signInHref} className={linkClass}>
                Sign in
              </a>
            </li>
          </FooterColumn>
          {networks.length > 0 ? (
            <FooterColumn title="Networks">
              <li>
                <Link href={NETWORKS_HREF} className={linkClass}>
                  All networks
                </Link>
              </li>
              {networks.map((page) => (
                <li key={page.href}>
                  <Link href={page.href} className={linkClass}>
                    <NetworkIcon network={page.slug} className="size-4" />
                    {page.name}
                  </Link>
                </li>
              ))}
            </FooterColumn>
          ) : null}
          {assistants.length > 0 ? (
            <FooterColumn title="AI assistants">
              {assistants.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={linkClass}>
                    {link.id ? <AssistantLogo id={link.id} size="footer" /> : null}
                    {link.label}
                  </Link>
                </li>
              ))}
            </FooterColumn>
          ) : null}
          {tools.length > 0 ? (
            <FooterColumn title="Free tools">
              {tools.map((page) => (
                <li key={page.href}>
                  <Link href={page.href} className={linkClass}>
                    {page.label}
                  </Link>
                </li>
              ))}
            </FooterColumn>
          ) : null}
          {legal.length > 0 ? (
            <FooterColumn title="Legal">
              {legal.map((page) => (
                <li key={page.href}>
                  <Link href={page.href} className={linkClass}>
                    {page.label}
                  </Link>
                </li>
              ))}
            </FooterColumn>
          ) : null}
          <FooterColumn title="Contact">
            <li>
              <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
                {CONTACT_EMAIL}
              </a>
            </li>
          </FooterColumn>
        </nav>
        {FEATURES.repoPublic ? <p className="mt-8 text-muted-foreground">Builtiz is open source under the AGPL-3.0 license.</p> : null}
      </div>
    </footer>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-body font-semibold">{title}</h2>
      <ul className="mt-2">{children}</ul>
    </div>
  );
}
