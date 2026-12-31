import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsRows } from '@/components/site/docs-rows';
import { ReferenceHeader } from '@/components/site/reference-header';
import { LEAD } from '@/components/site/site-pieces';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { PUBLISHED_RELEASE } from '@/lib/site-pages';
import { docsStructuredData, jsonLd } from '@/lib/site-structured-data';

export const metadata: Metadata = pageMetadata('/docs');

const { siteHost } = readSiteSettings(process.env);

const GUIDES = [
  { href: '/docs/self-host', label: 'Run your own copy', about: 'Start Builtiz on your own computer with Docker.' },
  { href: '/networks', label: 'Connect a social account', about: 'See what each network needs and what you can post there.' },
  { href: '/assistants', label: 'Connect an AI assistant', about: 'Let your assistant draft posts for you to approve.' },
  { href: '/support', label: 'Get help', about: 'Find an answer, or write to us.' },
];

/** The list of guides (builtiz.com/docs). Not found until a release is out (lib/site-pages.ts). */
export default function DocsHome() {
  if (!PUBLISHED_RELEASE) notFound();
  const pages = new Set(siteMap().map((page) => page.href));
  return (
    <article className="pb-20 lg:pb-28">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(docsStructuredData(siteOrigin(siteHost), '/docs', 'Docs', PUBLISHED_RELEASE.on)) }} /> : null}
      <ReferenceHeader art="puffin" title="Docs">
        <p className={LEAD}>Run your own copy, connect your accounts and work with an AI assistant.</p>
      </ReferenceHeader>
      <div className="mx-auto w-[90%] max-w-[42.5rem] pt-8 sm:pt-12">
        <DocsRows rows={GUIDES.filter(({ href }) => pages.has(href))} />
      </div>
    </article>
  );
}
