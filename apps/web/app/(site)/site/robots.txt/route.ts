import { robotsTxt, siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';

/** builtiz.com/robots.txt (the site host reads it inside `/site`, lib/site-host.ts). Built once, at build. */
export const dynamic = 'force-static';

export function GET(): Response {
  const { siteHost } = readSiteSettings(process.env);
  if (!siteHost) return new Response('Not found', { status: 404 });
  return new Response(robotsTxt(siteOrigin(siteHost)), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
