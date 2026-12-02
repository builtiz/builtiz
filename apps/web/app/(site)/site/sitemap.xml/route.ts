import { siteOrigin, sitemapXml } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';

/** builtiz.com/sitemap.xml (the site host reads it inside `/site`, lib/site-host.ts). Built once, at build. */
export const dynamic = 'force-static';

export function GET(): Response {
  const { siteHost } = readSiteSettings(process.env);
  if (!siteHost) return new Response('Not found', { status: 404 });
  return new Response(sitemapXml(siteOrigin(siteHost)), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
