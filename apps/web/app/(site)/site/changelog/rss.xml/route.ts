import { changelogEntries, changelogFeed } from '@/lib/site-changelog';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { PUBLISHED_RELEASE } from '@/lib/site-pages';

/** builtiz.com/changelog/rss.xml. Not found on a copy with no site, and until a release is out. */
export const dynamic = 'force-static';

export function GET(): Response {
  const { siteHost } = readSiteSettings(process.env);
  if (!siteHost || !PUBLISHED_RELEASE) return new Response('Not found', { status: 404 });
  return new Response(changelogFeed(siteOrigin(siteHost), changelogEntries(PUBLISHED_RELEASE)), { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
}
