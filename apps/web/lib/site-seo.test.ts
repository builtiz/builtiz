import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANTS, assistantPaths } from './site-assistants';
import { networkPaths } from './site-networks';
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
});
