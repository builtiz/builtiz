import { siteOrigin, sitemapXml } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';

/**
 * builtiz.com/sitemap.xml (the site host reads it inside `/site`, lib/site-host.ts). Static, redrawn on the first request
 * more than a day after its last drawing, like the pages it lists (app/(site)/layout.tsx): the assistant pages it names
 * depend on today's date in UTC.
 */
export const dynamic = 'force-static';
export const revalidate = 86400;

export function GET(): Response {
  const { siteHost } = readSiteSettings(process.env);
  if (!siteHost) return new Response('Not found', { status: 404 });
  return new Response(sitemapXml(siteOrigin(siteHost)), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
