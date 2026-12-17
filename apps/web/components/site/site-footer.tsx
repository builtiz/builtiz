import Link from 'next/link';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/site/network-icon';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { CONTACT_EMAIL, FEATURES } from '@/lib/site-claims';
import { footerGroups, type FooterLink } from '@/lib/site-map';

/**
 * The foot of every public page: one white card with a column per group, each under its own heading, from the one
 * list of pages (`footerGroups` in lib/site-map.ts), so a column shows only links to pages that exist; Networks, AI
 * assistants, Free tools and Legal are not drawn while they have none. Builtiz always holds Sign in, on the app's host.
 * Networks lists "All networks", then each network page, in the site's order; AI assistants, the same for each shown
 * assistant (Register 10 Dec, 6). Each network's and assistant's link starts with its mark, 16 px (10 Dec, 8); "All
 * networks" and "All assistants" have none and sit flush with the heading.
 */
export function SiteFooter({ signInHref }: { signInHref: string }) {
  const linkClass = 'inline-flex min-h-11 items-center gap-2 rounded-sm text-ink-secondary underline-offset-4 hover:text-foreground hover:underline sm:min-h-8 pointer-coarse:min-h-11';

  return (
    <footer className="mx-auto w-full max-w-site px-4 pb-10 sm:px-6">
      <div className="rounded-2xl bg-card px-6 py-8 shadow-card sm:px-8">
        <nav aria-label="Footer" className="flex flex-col gap-8 sm:flex-row sm:flex-wrap sm:gap-x-16 sm:gap-y-8 lg:gap-x-24">
          {footerGroups().map((group) => (
            <FooterColumn key={group.title} title={group.title}>
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={linkClass}>
                    <Mark mark={link.mark} />
                    {link.label}
                  </Link>
                </li>
              ))}
              {group.title === 'Builtiz' ? (
                <li>
                  {/* Another host: a plain link. The bar on a phone gives its room to the trial button later, so it stays here. */}
                  <a href={signInHref} className={linkClass}>
                    Sign in
                  </a>
                </li>
              ) : null}
            </FooterColumn>
          ))}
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

/** A network's mark or an assistant's maker's logo before its name; nothing for the site's own pages. */
function Mark({ mark }: { mark: FooterLink['mark'] }) {
  if (!mark) return null;
  return 'network' in mark ? <NetworkIcon network={mark.network} className="size-4" /> : <AssistantLogo id={mark.assistant} size="footer" />;
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-body font-semibold">{title}</h2>
      <ul className="mt-2">{children}</ul>
    </div>
  );
}
