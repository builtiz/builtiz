import { describe, expect, it } from 'vitest';
import { NAMED_CRAWLERS, robotsTxt, siteOrigin, sitemapPaths, sitemapXml } from './site-crawl';
import { assistantPaths } from './site-assistants';
import { networkPaths } from './site-networks';
import { SITE_PAGES } from './site-pages';

const ORIGIN = siteOrigin('builtiz.com');

describe('robots.txt', () => {
  const text = robotsTxt(ORIGIN);

  it('allows every crawler and disallows nothing', () => {
    expect(text).toContain('User-agent: *\nAllow: /');
    expect(text).not.toMatch(/Disallow/i);
  });

  it('names the search, AI answer and training crawlers in one group that allows everything', () => {
    for (const name of ['Googlebot', 'Google-Extended', 'OAI-SearchBot', 'GPTBot', 'Claude-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Applebot-Extended']) {
      expect(NAMED_CRAWLERS).toContain(name);
    }
    expect(text).toContain(`${NAMED_CRAWLERS.map((name) => `User-agent: ${name}`).join('\n')}\nAllow: /`);
  });

  it('names the sitemap at the site\'s own address', () => {
    expect(text).toContain('Sitemap: https://builtiz.com/sitemap.xml');
    expect(text).not.toContain('/site/');
  });
});

describe('sitemap.xml', () => {
  const xml = sitemapXml(ORIGIN);
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);

  it('lists the home page and every page that exists, and nothing else', () => {
    expect(locs).toEqual(['https://builtiz.com/', ...[...networkPaths(), ...assistantPaths(), ...SITE_PAGES].map((page) => `https://builtiz.com${page.href}`)]);
  });

  it('lists the assistants tested within 90 days: the four tested on 9 Dec 2026 (ChatGPT again on 10 Dec, Codex on 11 Dec, Claude Code on 12 Dec), none once every test lapsed', () => {
    const on = (iso: string) => [...sitemapXml(ORIGIN, sitemapPaths(new Date(`${iso}T12:00:00Z`))).matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const assistants = ['/assistants', '/assistants/claude', '/assistants/claude-code', '/assistants/codex', '/assistants/chatgpt'].map((path) => `https://builtiz.com${path}`);
    expect(on('2026-12-12').filter((loc) => loc!.includes('/assistants'))).toEqual(assistants);
    expect(on('2027-03-09').filter((loc) => loc!.includes('/assistants'))).toEqual(['/assistants', '/assistants/claude-code', '/assistants/codex', '/assistants/chatgpt'].map((path) => `https://builtiz.com${path}`));
    expect(on('2027-03-10').filter((loc) => loc!.includes('/assistants'))).toEqual(['/assistants', '/assistants/claude-code', '/assistants/codex'].map((path) => `https://builtiz.com${path}`));
    expect(on('2027-03-11').filter((loc) => loc!.includes('/assistants'))).toEqual(['/assistants', '/assistants/claude-code'].map((path) => `https://builtiz.com${path}`));
    expect(on('2027-03-12').filter((loc) => loc!.includes('/assistants'))).toEqual([]);
  });

  it('never lists the inner address, an app route or the app host', () => {
    expect(xml).not.toMatch(/\/site\/|app\.builtiz|sign-in|calendar/);
  });

  it('is a sitemap file search engines read', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    expect(xml.trimEnd().endsWith('</urlset>')).toBe(true);
  });
});
