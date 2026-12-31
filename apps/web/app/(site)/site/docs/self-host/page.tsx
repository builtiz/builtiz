import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsBlocks, DocsPage } from '@/components/site/docs-page';
import { DocsRows } from '@/components/site/docs-rows';
import { STEP } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { guideHref, IN_THE_GUIDE, ISSUES_HREF, selfHostSections } from '@/lib/self-host-page';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { PUBLISHED_RELEASE } from '@/lib/site-pages';
import { docsStructuredData, jsonLd } from '@/lib/site-structured-data';

export const metadata: Metadata = pageMetadata('/docs/self-host');

const { siteHost } = readSiteSettings(process.env);
const TITLE = 'Run your own copy';

/**
 * The short way to a running copy (builtiz.com/docs/self-host). Its words are in lib/self-host-page.ts, which a test
 * holds to docs/self-host.md. Not found until a release is out.
 */
export default function SelfHostPage() {
  const release = PUBLISHED_RELEASE;
  if (!release) notFound();
  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(docsStructuredData(siteOrigin(siteHost), '/docs/self-host', TITLE, release.checked)) }} /> : null}
      <DocsPage
        title={TITLE}
        lead="Run all of Builtiz on your own computer with Docker. Try it with a made-up account, or post to your own."
        checked={{ on: release.checked, release: `v${release.version}` }}
        sections={[
          ...selfHostSections(release).map(({ id, title, blocks }) => ({ id, title, body: <DocsBlocks blocks={blocks} /> })),
          {
            id: 'more',
            title: 'Settings, backups and updates',
            body: (
              <>
                <p className={STEP}>These open the full guide on GitHub, for the same release.</p>
                <DocsRows rows={IN_THE_GUIDE.map(({ heading, label, about }) => ({ href: guideHref(release, heading), label, about }))} />
              </>
            ),
          },
          {
            id: 'help',
            title: 'Need help?',
            body: (
              <p className={STEP}>
                <TextLink href={ISSUES_HREF}>Open an issue on GitHub</TextLink>. We answer when we can. Never add your keys, your <code translate="no">.env</code> file or a backup.
              </p>
            ),
          },
        ]}
      />
    </>
  );
}
