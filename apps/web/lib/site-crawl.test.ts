import { describe, expect, it } from 'vitest';
import { NAMED_CRAWLERS, robotsTxt, siteOrigin, sitemapPaths, sitemapXml } from './site-crawl';
import { siteMap } from './site-map';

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
    expect(locs).toEqual(siteMap().map((page) => `https://builtiz.com${page.href}`));
    expect(locs[0]).toBe('https://builtiz.com/');
  });

  it('lists the assistants tested within 90 days: ChatGPT tested 10 Dec 2026, Codex 11 Dec, Claude Code and Claude 12 Dec, Gemini 1 Jan 2027, OpenCode and Mistral Vibe 2 Jan 2027, only the general MCP guide once every test lapsed', () => {
    const on = (iso: string) => [...sitemapXml(ORIGIN, sitemapPaths(new Date(`${iso}T12:00:00Z`))).matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const assistants = ['/assistants', '/assistants/claude', '/assistants/claude-code', '/assistants/codex', '/assistants/chatgpt'].map((path) => `https://builtiz.com${path}`);
    expect(on('2026-12-12').filter((loc) => loc!.includes('/assistants'))).toEqual(assistants);
    expect(on('2026-12-31').filter((loc) => loc!.includes('/assistants'))).toEqual(assistants);
    expect(on('2027-01-01').filter((loc) => loc!.includes('/assistants'))).toEqual([...assistants, `${ORIGIN}/assistants/gemini`]);
    expect(on('2027-01-02').filter((loc) => loc!.includes('/assistants'))).toEqual([...assistants.slice(0, 4), `${ORIGIN}/assistants/opencode`, assistants[4], `${ORIGIN}/assistants/gemini`, `${ORIGIN}/assistants/mistral-vibe`]);
    expect(on('2027-03-09').filter((loc) => loc!.includes('/assistants'))).toEqual([...assistants.slice(0, 4), `${ORIGIN}/assistants/opencode`, assistants[4], `${ORIGIN}/assistants/gemini`, `${ORIGIN}/assistants/mistral-vibe`]);
    expect(on('2027-03-10').filter((loc) => loc!.includes('/assistants'))).toEqual(['/assistants', '/assistants/claude', '/assistants/claude-code', '/assistants/codex', '/assistants/opencode', '/assistants/gemini', '/assistants/mistral-vibe'].map((path) => `https://builtiz.com${path}`));
    expect(on('2027-03-11').filter((loc) => loc!.includes('/assistants'))).toEqual(['/assistants', '/assistants/claude', '/assistants/claude-code', '/assistants/opencode', '/assistants/gemini', '/assistants/mistral-vibe'].map((path) => `https://builtiz.com${path}`));
    expect(on('2027-03-12').filter((loc) => loc!.includes('/assistants'))).toEqual([`${ORIGIN}/assistants`, `${ORIGIN}/assistants/opencode`, `${ORIGIN}/assistants/gemini`, `${ORIGIN}/assistants/mistral-vibe`]);
    expect(on('2027-03-31').filter((loc) => loc!.includes('/assistants'))).toEqual([`${ORIGIN}/assistants`, `${ORIGIN}/assistants/opencode`, `${ORIGIN}/assistants/gemini`, `${ORIGIN}/assistants/mistral-vibe`]);
    expect(on('2027-04-01').filter((loc) => loc!.includes('/assistants'))).toEqual([`${ORIGIN}/assistants`, `${ORIGIN}/assistants/opencode`, `${ORIGIN}/assistants/mistral-vibe`]);
    expect(on('2027-04-02').filter((loc) => loc!.includes('/assistants'))).toEqual([`${ORIGIN}/assistants`]);
  });

  it('never lists the inner address, an app route or the app host', () => {
    expect(xml).not.toMatch(/\/site\/|app\.builtiz|sign-in|calendar/);
  });

  it('is a sitemap file search engines read', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    expect(xml.trimEnd().endsWith('</urlset>')).toBe(true);
  });
});
