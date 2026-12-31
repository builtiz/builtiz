import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANTS, ASSISTANTS_HREF } from './site-assistants';
import { isBrandFile } from './site-host';
import { pageMetadata, siteMap } from './site-map';
import { networkPages } from './site-networks';
import { RELEASE_PAGES, sitePages } from './site-pages';
import { planNames } from './site-pricing';
import { assistantSeo, DESCRIPTION_MAX, fullTitle, metadataOf, setWhole, shareImage, SITE_NAME, SITE_SEO, TITLE_MAX, TITLE_TEMPLATE, type PageSeo, type SitePath } from './site-seo';

const pages = Object.entries(SITE_SEO) as [SitePath, PageSeo][];

describe('search fields', () => {
  it('has a title and description for every page that exists, and for no other', () => {
    // `/assistants` has its fields ready and is drawn only once an assistant is shown (lib/site-assistants.ts).
    // An assistant's own page makes its fields from its name (`assistantSeo`), so only the list is here.
    const map = siteMap();
    // The docs and the changelog have theirs ready too, and wait for a release (lib/site-pages.ts).
    const hidden: string[] = [ASSISTANTS_HREF, ...RELEASE_PAGES.map((page) => page.href)].filter((path) => !map.some((one) => one.href === path));
    const drawn = map.map((page) => page.href).filter((path) => !/^\/assistants\/./.test(path));
    expect(Object.keys(SITE_SEO).sort()).toEqual([...drawn, ...hidden].sort());
    // The map carries each page's own fields: the hand-written ones, and an assistant's made from its name.
    for (const page of map) expect(page.seo, page.href).toEqual(page.group === 'assistants' && page.href !== ASSISTANTS_HREF ? assistantSeo(page.label) : SITE_SEO[page.href as SitePath]);
  });

  it('keeps every assistant page\'s title and description short enough, each its own', () => {
    for (const assistant of ASSISTANTS) {
      const seo = assistantSeo(assistant.name);
      expect(fullTitle(seo).length, assistant.id).toBeLessThanOrEqual(TITLE_MAX);
      expect(seo.description.length, assistant.id).toBeLessThanOrEqual(DESCRIPTION_MAX);
    }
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

  it('describes scheduling and delivery status without guaranteeing an exact posting time', () => {
    expect(SITE_SEO['/'].description).toContain('schedule');
    expect(SITE_SEO['/'].description).toContain('status');
    expect(SITE_SEO['/'].description).not.toContain('at the time you choose');
  });

  it('keeps every title and description short enough that results do not cut them', () => {
    for (const [path, seo] of pages) {
      expect(fullTitle(seo).length, path).toBeLessThanOrEqual(TITLE_MAX);
      expect(seo.description.length, path).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(seo.description, path).toMatch(/^[A-Z].*\.$/);
    }
  });

  it('never says Builtiz twice in a title: a title that names Builtiz is set whole, past the template (the 13 Dec site audit)', () => {
    const titles = [...pages.map(([, seo]) => seo), ...ASSISTANTS.map((assistant) => assistantSeo(assistant.name))];
    for (const seo of titles) {
      expect(fullTitle(seo).match(/\bBuiltiz\b/g), fullTitle(seo)).toHaveLength(1);
      expect(fullTitle(seo), seo.title).not.toMatch(/Builtiz, Builtiz/);
    }
    // The ones that name it pass the template as they are; the rest get ", Builtiz".
    expect(fullTitle(SITE_SEO['/networks'])).toBe('Networks Builtiz posts to');
    expect(fullTitle(assistantSeo('Claude'))).toBe('Builtiz in Claude: draft and schedule posts');
    expect(fullTitle(SITE_SEO['/privacy'])).toBe('Privacy policy, Builtiz');
    expect(pageMetadata('/data-deletion').title).toEqual({ absolute: 'Delete your Builtiz data' });
    expect(pageMetadata('/privacy').title).toBe('Privacy policy');
    // A word that only holds the name is not the name.
    expect(setWhole({ title: 'Builtizers', description: '' })).toBe(false);
    expect(TITLE_TEMPLATE).toBe(`%s, ${SITE_NAME}`);
  });

  it('names the plans in the pricing title, from their list, with no number', () => {
    expect(fullTitle(SITE_SEO['/pricing'])).toBe('Builtiz pricing: Free, Builder and Pro plans');
    expect(SITE_SEO['/pricing'].title).toBe(`Builtiz pricing: ${planNames()} plans`);
    expect(SITE_SEO['/pricing'].title).not.toMatch(/\d/);
  });

  it('sets the site\'s title template from this file, in the site\'s own layout (app/layout.tsx is the app\'s, hashed by the pictures\' check)', () => {
    const layout = readFileSync(join(__dirname, '..', 'app/(site)/layout.tsx'), 'utf8');
    expect(layout).toContain('title: { default: SITE_NAME, template: TITLE_TEMPLATE }');
    expect(layout).toMatch(/import \{ SITE_NAME, TITLE_TEMPLATE \} from '@\/lib\/site-seo';/);
    // The app's own screens keep the same template in app/layout.tsx: the two may never differ.
    const app = readFileSync(join(__dirname, '..', 'app/layout.tsx'), 'utf8');
    expect(app).toContain(`title: { default: '${SITE_NAME}', template: '${TITLE_TEMPLATE}' }`);
  });

  it('says "scheduler" in the home page title and description, set whole', () => {
    expect(SITE_SEO['/'].title).toMatch(/scheduler/);
    expect(SITE_SEO['/'].description).toMatch(/scheduler/);
    expect(SITE_SEO['/'].description).toContain('multiple accounts');
    expect(pageMetadata('/').title).toEqual({ absolute: SITE_SEO['/'].title });
  });

  it('gives no two pages the same title or description', () => {
    expect(new Set(pages.map(([, seo]) => fullTitle(seo))).size).toBe(pages.length);
    expect(new Set(pages.map(([, seo]) => seo.description)).size).toBe(pages.length);
  });

  it('builds the link card from the same words, at the page\'s own address, with the link preview', () => {
    for (const [path, seo] of pages) {
      // From the fields alone, so a page hidden today (a named assistant after its test lapses) is still held to this.
      const meta = metadataOf(path, seo);
      const image = shareImage(path);
      expect(meta.alternates?.canonical).toBe(path);
      expect(meta.openGraph).toEqual({ type: 'website', siteName: 'Builtiz', locale: 'en_US', url: path, title: fullTitle(seo), description: seo.description, images: [image] });
      expect(meta.twitter).toEqual({ card: 'summary_large_image', title: fullTitle(seo), description: seo.description, images: [image] });
      expect(JSON.stringify(meta)).not.toMatch(/\/site\//);
    }
  });

  it('ships a distinct 1200 by 630 image for every public marketing page', () => {
    const marketing = siteMap(new Date(), { pages: sitePages({ version: '0.1.0', on: '2027-01-01', checked: '2027-01-01' }) }).filter((page) => page.group !== 'legal' && page.group !== 'support');
    const urls = new Set<string>();
    for (const page of marketing) {
      const image = shareImage(page.href);
      const png = readFileSync(join(__dirname, '..', 'public', image.url));
      expect(isBrandFile(image.url), page.href).toBe(true);
      expect(urls.has(image.url), page.href).toBe(false);
      expect(png.readUInt32BE(16), page.href).toBe(image.width);
      expect(png.readUInt32BE(20), page.href).toBe(image.height);
      expect(metadataOf(page.href, page.seo).openGraph?.images).toEqual([image]);
      expect(metadataOf(page.href, page.seo).twitter?.images).toEqual([image]);
      urls.add(image.url);
    }
    expect(shareImage('/terms')).toEqual(shareImage('/'));
    expect(shareImage('/networks/instagram').alt).toContain('test accounts only');
    expect(shareImage('/networks/x').alt).toContain('paid Builtiz plan');
  });
});
