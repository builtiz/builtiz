import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ASSISTANTS, ASSISTANTS_HREF, shownAssistants } from './site-assistants';
import { barLinks, footerGroups, pageMetadata, siteMap, sitemapPaths } from './site-map';
import { NETWORKS_HREF, networkPages } from './site-networks';
import { SITE_PAGES } from './site-pages';

const web = join(__dirname, '..');
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const claude = ASSISTANTS.find((one) => one.id === 'claude')!;
// Tested on a set day, so a later walk (a new lastTested) leaves these tests as they are.
const testedOn = (iso: string) => [{ ...claude, lastTested: iso }];
const shownOn = (on: string, tested = testedOn('2026-12-12')) => ({ assistants: shownAssistants(day(on), tested) });

describe('the one list of pages (the 13 Dec site audit)', () => {
  it('lists home, the network part, the assistant part, then the site\'s own pages, in the sitemap\'s order', () => {
    const on = day('2026-12-13');
    expect(sitemapPaths(on)).toEqual([
      '/',
      NETWORKS_HREF,
      ...networkPages().map((page) => page.href),
      ASSISTANTS_HREF,
      ...shownAssistants(on).map((one) => `/assistants/${one.id}`),
      ...SITE_PAGES.map((page) => page.href),
    ]);
  });

  it('keeps the MCP guide available while hiding named assistant pages 90 days after their tests', () => {
    expect(siteMap(day('2026-12-13'), { networks: [], assistants: [] }).map((page) => page.href)).toEqual(['/', ASSISTANTS_HREF, ...SITE_PAGES.map((page) => page.href)]);
    expect(sitemapPaths(day('2027-03-11'), shownOn('2027-03-11')).filter((path) => path.startsWith(ASSISTANTS_HREF))).toEqual([ASSISTANTS_HREF, '/assistants/claude']);
    expect(sitemapPaths(day('2027-03-12'), shownOn('2027-03-12')).filter((path) => path.startsWith(ASSISTANTS_HREF))).toEqual([ASSISTANTS_HREF]);
  });

  it.each(['https://', 'https://user:pass@example.invalid/mcp', 'ftp://example.invalid'])('keeps only the general guide for an invalid connection address', (address) => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', address);
    try {
      const at = day('2026-12-13');
      expect(sitemapPaths(at, { assistants: [claude] }).filter(path => path.startsWith(ASSISTANTS_HREF))).toEqual([ASSISTANTS_HREF]);
      expect(pageMetadata('/assistants/claude', at, { assistants: [claude] })).toEqual({});
      expect(pageMetadata('/assistants', at).alternates?.canonical).toBe(ASSISTANTS_HREF);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses two pages at one address, so no link is listed twice', () => {
    expect(() => siteMap(day('2026-12-13'), { pages: [...SITE_PAGES, { href: '/pricing', label: 'Pricing again', group: 'builtiz' }] })).toThrow(/Two public pages are listed at \/pricing/);
  });

  it('refuses a page with no title or description, so none is drawn without them', () => {
    expect(() => siteMap(day('2026-12-13'), { pages: [{ href: '/changelog', label: 'Changelog', group: 'builtiz' }] })).toThrow(/\/changelog has no title or description/);
  });

  it('gives a page drawn today its metadata, and a page not drawn none', () => {
    expect(pageMetadata('/pricing', day('2026-12-13')).alternates?.canonical).toBe('/pricing');
    expect(pageMetadata('/assistants/claude', day('2026-12-13'), shownOn('2026-12-13')).title).toEqual({ absolute: 'Builtiz in Claude: draft and schedule posts' });
    expect(pageMetadata('/assistants/claude', day('2027-03-12'), shownOn('2027-03-12'))).toEqual({});
    expect(pageMetadata('/assistants', day('2027-03-12'), shownOn('2027-03-12')).alternates?.canonical).toBe(ASSISTANTS_HREF);
    expect(pageMetadata('/assistants/nope', day('2026-12-13'))).toEqual({});
  });

  it('is read by no browser code: the bar\'s links get their places from the server', () => {
    const browser = ['components/site/bar-link.tsx', 'components/site/site-menu.tsx', 'components/site/launch-button.tsx', 'components/site/early-access-form.tsx', 'lib/site-bar.ts'];
    for (const file of browser) expect(readFileSync(join(web, file), 'utf8'), file).not.toMatch(/from '[^']*site-map'/);
  });
});

describe("the site bar's links", () => {
  const site = [
    { href: '/pricing', label: 'Pricing', group: 'builtiz' as const },
    { href: '/privacy', label: 'Privacy policy', group: 'legal' as const },
  ];
  const bar = (lists: Parameters<typeof siteMap>[1]) => barLinks(siteMap(day('2026-12-13'), { pages: site, ...lists }));

  it('leads with Networks while a network page is drawn, then the Builtiz pages, never a legal page', () => {
    expect(bar({ assistants: [] })).toEqual([
      { href: NETWORKS_HREF, label: 'Networks' },
      { href: ASSISTANTS_HREF, label: 'AI assistants' },
      { href: '/pricing', label: 'Pricing' },
    ]);
  });

  it('puts AI assistants second while an assistant is shown: Networks, AI assistants, Pricing (Register 10 Dec, 1)', () => {
    expect(bar({ assistants: [claude] })).toEqual([
      { href: NETWORKS_HREF, label: 'Networks' },
      { href: ASSISTANTS_HREF, label: 'AI assistants' },
      { href: '/pricing', label: 'Pricing' },
    ]);
    expect(bar({ networks: [], assistants: [claude] })).toEqual([
      { href: ASSISTANTS_HREF, label: 'AI assistants' },
      { href: '/pricing', label: 'Pricing' },
    ]);
  });

  it('keeps the AI assistants menu when the last named test lapses', () => {
    const tested = testedOn('2026-12-10');
    expect(barLinks(siteMap(day('2026-12-10'), shownOn('2026-12-10', tested))).map((link) => link.label)).toEqual(['Networks', 'AI assistants', 'Pricing', 'Product tour', 'Compare tools']);
    expect(barLinks(siteMap(day('2027-03-10'), shownOn('2027-03-10', tested))).map((link) => link.label)).toEqual(['Networks', 'AI assistants', 'Pricing', 'Product tour', 'Compare tools']);
  });

  it('keeps the general AI assistants link when no networks or named assistants are listed', () => {
    expect(bar({ networks: [], assistants: [] })).toEqual([{ href: ASSISTANTS_HREF, label: 'AI assistants' }, { href: '/pricing', label: 'Pricing' }]);
  });

  it('leads with Networks today: six networks are live (9 Dec 2026)', () => {
    expect(barLinks()[0]).toEqual({ href: NETWORKS_HREF, label: 'Networks' });
  });

  it('holds no legal page or free tool from the real list', () => {
    const footerOnly = new Set(SITE_PAGES.filter((page) => page.group !== 'builtiz').map((page) => page.href));
    expect(barLinks().filter((link) => footerOnly.has(link.href))).toEqual([]);
  });

  it('links only to a page that has its route in the site', () => {
    for (const link of barLinks()) expect(existsSync(join(web, 'app/(site)/site', link.href, 'page.tsx')), link.href).toBe(true);
  });
});

describe("the footer's groups", () => {
  it('keeps all public assistants together, even with more than fifteen guides', () => {
    const assistants = Array.from({ length: 16 }, (_, i) => ({ id: `example-${i}`, name: `Example ${i}` }));
    const groups = footerGroups(siteMap(day('2026-12-13'), { assistants }));
    expect(groups.find(({ title }) => title === 'AI assistants')!.links.map(({ href }) => href)).toEqual([
      ASSISTANTS_HREF, ...assistants.map(({ id }) => `/assistants/${id}`),
    ]);
  });

  it('holds Builtiz, Networks, AI assistants, Free tools, Support and Legal, in that order, each from the list', () => {
    const groups = footerGroups(siteMap(day('2026-12-13')));
    expect(groups.map((group) => group.title)).toEqual(['Builtiz', 'Networks', 'AI assistants', 'Free tools', 'Support', 'Legal']);
    expect(groups[0]!.links).toEqual(SITE_PAGES.filter((page) => page.group === 'builtiz').map(({ href, label }) => ({ href, label })));
    expect(groups[1]!.links[0]).toEqual({ href: NETWORKS_HREF, label: 'All networks' });
    // A network in review is in the sitemap, not the footer (decision 1A, 14 Dec 2026).
    expect(groups[1]!.links.slice(1)).toEqual(networkPages().filter((page) => !page.inReview).map((page) => ({ href: page.href, label: page.name, mark: { network: page.slug } })));
    expect(groups[4]!.links.map((link) => link.href)).toEqual(['/support']);
    expect(groups[5]!.links.map((link) => link.href)).toEqual(SITE_PAGES.filter((page) => page.group === 'legal').map((page) => page.href));
  });

  it('links every page the sitemap lists but home and a network in review, and nothing else', () => {
    const on = day('2026-12-13');
    const linked = footerGroups(siteMap(on)).flatMap((group) => group.links.map((link) => link.href));
    const review: string[] = networkPages().filter((page) => page.inReview).map((page) => page.href);
    expect(review).toEqual(['/networks/instagram', '/networks/youtube']);
    expect(linked.sort()).toEqual(sitemapPaths(on).filter((path) => path !== '/' && !review.includes(path)).sort());
  });

  it('leaves out a group with no page, but always draws Builtiz, which holds Sign in', () => {
    const groups = footerGroups(siteMap(day('2027-03-12'), { networks: [], assistants: [], pages: [] }));
    expect(groups).toEqual([{ title: 'Builtiz', links: [] }, { title: 'AI assistants', links: [{ href: ASSISTANTS_HREF, label: 'All assistants' }] }]);
  });
});
