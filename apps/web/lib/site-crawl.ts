/**
 * What the site tells search engines and AI answer engines (docs/site-guide.md, "Sitemap and robots"), as plain
 * text built here and tested (site-crawl.test.ts). The route handlers in `app/(site)/site/robots.txt` and
 * `app/(site)/site/sitemap.xml` only send it. They live inside the site's folder, so on the app's host
 * (app.builtiz.com) `/robots.txt` and `/sitemap.xml` answer not-found, and its pages keep `noindex` (lib/site-host.ts).
 */
import { assistantPaths } from './site-assistants';
import { networkPaths } from './site-networks';
import { SITE_PAGES } from './site-pages';
import { sitePaths } from './site-seo';

/**
 * Crawlers named one by one, each allowed everywhere (decided 2 Dec 2026: search bots and AI bots, training bots too).
 * `*` allows every other crawler already; the names make the choice plain to a reader, and a crawler that reads only
 * its own group finds it. Tokens checked on 2 Dec 2026 in each company's own documentation.
 */
export const NAMED_CRAWLERS = [
  // Google: its search, and the token that lets Gemini train and answer from the pages.
  'Googlebot',
  'Google-Extended',
  // OpenAI: ChatGPT search, training, and pages a person asks ChatGPT to open.
  'OAI-SearchBot',
  'GPTBot',
  'ChatGPT-User',
  // Anthropic: Claude's search, training, and pages a person asks Claude to open.
  'Claude-SearchBot',
  'ClaudeBot',
  'Claude-User',
  // Perplexity: its search, and pages a person asks it to open.
  'PerplexityBot',
  'Perplexity-User',
  // Apple: its search, and the token that lets Apple's models train on the pages.
  'Applebot',
  'Applebot-Extended',
] as const;

/** The site's own address: `https://builtiz.com`, with no path. */
export function siteOrigin(siteHost: string): string {
  return `https://${siteHost}`;
}

export function robotsTxt(origin: string): string {
  return [
    '# Builtiz welcomes search engines and AI answer engines, training crawlers too.',
    '',
    ...NAMED_CRAWLERS.map((name) => `User-agent: ${name}`),
    'Allow: /',
    '',
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

/**
 * Every public page that exists, by its address on the site's host: what the sitemap lists, and the only addresses
 * the site's analytics counts (lib/site-analytics.ts). Read at build, as both are built.
 */
export function sitemapPaths(day: Date = new Date()): string[] {
  return sitePaths(SITE_PAGES, networkPaths(), assistantPaths(day));
}

/** The sitemap: every public page at its one address on the site's host, and nothing else. */
export function sitemapXml(origin: string, paths: string[] = sitemapPaths()): string {
  const urls = paths.map((path) => `  <url><loc>${origin}${path === '/' ? '/' : path}</loc></url>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n');
}
