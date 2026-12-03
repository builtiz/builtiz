import { describe, expect, it } from 'vitest';
import { SITE_PAGES } from './site-pages';
import { DESCRIPTION_MAX, fullTitle, pageMetadata, SITE_SEO, sitePaths, TITLE_MAX, type PageSeo, type SitePath } from './site-seo';

const pages = Object.entries(SITE_SEO) as [SitePath, PageSeo][];

describe('search fields', () => {
  it('has a title and description for every page that exists, and for no other', () => {
    expect(Object.keys(SITE_SEO).sort()).toEqual(sitePaths().sort());
    expect(sitePaths()).toEqual(['/', ...SITE_PAGES.map((page) => page.href)]);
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

  it('builds the link card from the same words, at the page\'s own address, with no image yet', () => {
    for (const [path, seo] of pages) {
      const meta = pageMetadata(path);
      expect(meta.alternates?.canonical).toBe(path);
      expect(meta.openGraph).toEqual({ type: 'website', siteName: 'Builtiz', locale: 'en_US', url: path, title: fullTitle(seo), description: seo.description });
      expect(meta.twitter).toEqual({ card: 'summary', title: fullTitle(seo), description: seo.description });
      expect(JSON.stringify(meta)).not.toMatch(/\/site\/|image/);
    }
  });
});
