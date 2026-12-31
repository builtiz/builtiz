import { describe, expect, it } from 'vitest';
import { ASSISTANTS, shownAssistants } from './site-assistants';
import { siteOrigin, sitemapXml } from './site-crawl';
import { pageMetadata, siteMap, sitemapPaths, type SiteLists } from './site-map';

const ORIGIN = siteOrigin('builtiz.com');
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const claude = ASSISTANTS.find((assistant) => assistant.id === 'claude')!;
const tested = [{ ...claude, lastTested: '2026-12-12' }];

function discoveryOn(iso: string) {
  const on = day(iso);
  const lists: Partial<SiteLists> = { assistants: shownAssistants(on, tested) };
  const map = siteMap(on, lists);
  const locs = [...sitemapXml(ORIGIN, sitemapPaths(on, lists)).matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]!);
  return { on, lists, map, locs };
}

describe('public site discovery', () => {
  it.each([
    ['the final day an assistant is fresh', '2027-03-11'],
    ['the first day every assistant is stale', '2027-03-12'],
  ])('keeps every sitemap URL on the public host and equal to its page canonical on %s', (_label, iso) => {
    const { on, lists, map, locs } = discoveryOn(iso);

    expect(locs).toEqual(map.map((page) => new URL(page.href, `${ORIGIN}/`).href));
    for (const [index, page] of map.entries()) {
      const metadata = pageMetadata(page.href as Parameters<typeof pageMetadata>[0], on, lists);
      const canonical = metadata.alternates?.canonical;
      expect(canonical, page.href).toBe(page.href);
      expect(metadata.openGraph?.url, page.href).toBe(page.href);

      const discovered = new URL(locs[index]!);
      expect(discovered.origin, page.href).toBe(ORIGIN);
      expect(discovered.pathname, page.href).toBe(page.href);
      expect(discovered.href, page.href).not.toMatch(/localhost|127\.0\.0\.1|0\.0\.0\.0|\.local\b|app\.builtiz\.com|\/site\//);
    }
  });

  it('removes an expired assistant from both discovery and canonical metadata', () => {
    const fresh = discoveryOn('2027-03-11');
    const stale = discoveryOn('2027-03-12');
    const assistantPath = '/assistants/claude';

    expect(fresh.locs).toContain(`${ORIGIN}${assistantPath}`);
    expect(pageMetadata(assistantPath, fresh.on, fresh.lists).alternates?.canonical).toBe(assistantPath);
    expect(stale.locs).not.toContain(`${ORIGIN}${assistantPath}`);
    expect(stale.locs).toContain(`${ORIGIN}/assistants`);
    expect(pageMetadata('/assistants', stale.on, stale.lists).alternates?.canonical).toBe('/assistants');
    expect(pageMetadata(assistantPath, stale.on, stale.lists)).toEqual({});
  });
});
