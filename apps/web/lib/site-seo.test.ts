import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANTS, assistantPaths } from './site-assistants';
import { liveNetworkNames, networksSentence } from './site-claims';
import { networkPages, networkPaths } from './site-networks';
import { SITE_PAGES } from './site-pages';
import { assistantSeo, DESCRIPTION_MAX, fullTitle, LINK_PREVIEW, pageMetadata, SITE_SEO, sitePaths, TITLE_MAX, type PageSeo, type SitePath } from './site-seo';

const pages = Object.entries(SITE_SEO) as [SitePath, PageSeo][];

describe('search fields', () => {
  it('has a title and description for every page that exists, and for no other', () => {
    // `/assistants` has its fields ready and is drawn only once an assistant is shown (lib/site-assistants.ts).
    // An assistant's own page makes its fields from its name (`assistantSeo`), so only the list is here.
    const hidden = ['/assistants'].filter((path) => !assistantPaths().some((one) => one.href === path));
    const drawn = sitePaths(SITE_PAGES, networkPaths(), assistantPaths()).filter((path) => !/^\/assistants\/./.test(path));
    expect(Object.keys(SITE_SEO).sort()).toEqual([...drawn, ...hidden].sort());
  });

  it('keeps every assistant page\'s title and description short enough, each its own', () => {
    for (const assistant of ASSISTANTS) {
      const seo = assistantSeo(assistant.name);
      expect(fullTitle(seo).length, assistant.id).toBeLessThanOrEqual(TITLE_MAX);
      expect(seo.description.length, assistant.id).toBeLessThanOrEqual(DESCRIPTION_MAX);
    }
    expect(sitePaths()).toEqual(['/', ...SITE_PAGES.map((page) => page.href)]);
    expect(sitePaths(SITE_PAGES, networkPaths())).toEqual(['/', ...networkPaths().map((page) => page.href), ...SITE_PAGES.map((page) => page.href)]);
  });

  it('counts a network page\'s steps in its description from the page itself, never a number typed in', () => {
    for (const page of networkPages()) {
      const description = SITE_SEO[page.href as SitePath]?.description ?? '';
      const said = description.match(/in (\d+) steps?\b/);
      if (said) expect(Number(said[1]), page.slug).toBe(page.steps.length);
    }
    expect(SITE_SEO['/networks/bluesky'].description).toContain(`in ${networkPages().find((one) => one.slug === 'bluesky')!.steps.length} steps`);
    const seo = readFileSync(join(__dirname, 'site-seo.ts'), 'utf8');
    expect(seo).not.toMatch(/in \d+ steps/);
  });

  it('keeps every title and description short enough that results do not cut them', () => {
    for (const [path, seo] of pages) {
      expect(fullTitle(seo).length, path).toBeLessThanOrEqual(TITLE_MAX);
      expect(seo.description.length, path).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(seo.description, path).toMatch(/^[A-Z].*\.$/);
    }
  });

  it('says "scheduler" in the home page title and description, set whole', () => {
    expect(SITE_SEO['/'].title).toMatch(/scheduler/);
    expect(SITE_SEO['/'].description).toMatch(/scheduler/);
    expect(pageMetadata('/').title).toEqual({ absolute: SITE_SEO['/'].title });
  });

  it('gives no two pages the same title or description', () => {
    expect(new Set(pages.map(([, seo]) => fullTitle(seo))).size).toBe(pages.length);
    expect(new Set(pages.map(([, seo]) => seo.description)).size).toBe(pages.length);
  });

  it('builds the link card from the same words, at the page\'s own address, with the link preview', () => {
    for (const [path, seo] of pages) {
      const meta = pageMetadata(path);
      expect(meta.alternates?.canonical).toBe(path);
      expect(meta.openGraph).toEqual({ type: 'website', siteName: 'Builtiz', locale: 'en_US', url: path, title: fullTitle(seo), description: seo.description, images: [LINK_PREVIEW] });
      expect(meta.twitter).toEqual({ card: 'summary_large_image', title: fullTitle(seo), description: seo.description, images: [LINK_PREVIEW] });
      expect(JSON.stringify(meta)).not.toMatch(/\/site\//);
    }
  });

  it('has the link preview it names, in public/brand', () => {
    expect(existsSync(join(__dirname, '..', 'public', LINK_PREVIEW.url))).toBe(true);
  });

  it('names the live networks in the link preview, in its words and in its picture', () => {
    const live = liveNetworkNames();
    expect(LINK_PREVIEW.alt).toContain(`For ${networksSentence(live)}.`);
    // The picture is rendered by hand (scripts/brand/README.md): when a network opens or closes, render it again from
    // the template and update the list beside it.
    const drawn = (JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'scripts', 'brand', 'link-preview.json'), 'utf8')) as { networks: string[] }).networks;
    expect(drawn, 'link-preview.png names other networks than the live ones: render it again (scripts/brand/README.md)').toEqual(live);
    const template = readFileSync(join(__dirname, '..', '..', '..', 'scripts', 'brand', 'link-preview.html'), 'utf8');
    expect(template).toContain(`For ${networksSentence(drawn)}.`);
  });
});
