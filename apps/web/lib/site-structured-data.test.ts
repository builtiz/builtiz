import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTACT_EMAIL } from './site-claims';
import { isBrandFile } from './site-host';
import { networkPages } from './site-networks';
import { assistantPageStructuredData, assistantsStructuredData, homeStructuredData, jsonLd, LOGO, networkPageStructuredData, networksStructuredData, toolStructuredData } from './site-structured-data';
import { SITE_SEO } from './site-seo';
import { MASTODON_TOOL_HREF } from './site-tools';

const data = homeStructuredData('https://builtiz.com');
const graph = data['@graph'] as Record<string, unknown>[];
const byType = (type: string) => graph.find((node) => node['@type'] === type)!;

describe('the home page structured data', () => {
  it('says who Builtiz is and names the site, at the site\'s own address', () => {
    expect(byType('Organization')).toMatchObject({ name: 'Builtiz', url: 'https://builtiz.com/', email: CONTACT_EMAIL, logo: { '@type': 'ImageObject', url: 'https://builtiz.com/apple-icon.png' } });
    expect(byType('WebSite')).toMatchObject({ name: 'Builtiz', url: 'https://builtiz.com/', publisher: { '@id': 'https://builtiz.com/#organization' } });
    expect(JSON.stringify(data)).not.toContain('/site/');
  });

  it('uses a PNG logo that exists, at its real size, on an address the site host serves', () => {
    const file = join(__dirname, '..', 'app', LOGO.url);
    const png = readFileSync(file);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([LOGO.size, LOGO.size]);
    expect(LOGO.size).toBeGreaterThanOrEqual(112);
    expect(isBrandFile(LOGO.url)).toBe(true);
  });

  it('claims nothing that is not true today: no app without an offer, no ratings, reviews, prices or offers, no person', () => {
    const text = JSON.stringify(data);
    for (const field of ['aggregateRating', 'review', 'offers', 'price', 'founder', 'author', 'Person', 'sameAs', 'SoftwareApplication']) {
      expect(text).not.toContain(`"${field}`);
    }
  });

  it('cannot end its script early', () => {
    expect(jsonLd({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });
});

describe('a network page structured data', () => {
  it('names the page and where it sits: the home page, the list of networks, then the page', () => {
    for (const page of networkPages()) {
    const graph = networkPageStructuredData('https://builtiz.com', page)['@graph'] as Record<string, unknown>[];
    expect(graph.find((node) => node['@type'] === 'WebPage')).toMatchObject({ url: `https://builtiz.com${page.href}`, name: page.title });
    const crumbs = (graph.find((node) => node['@type'] === 'BreadcrumbList')!.itemListElement as { item: string }[]).map((crumb) => crumb.item);
    expect(crumbs).toEqual(['https://builtiz.com/', 'https://builtiz.com/networks', `https://builtiz.com${page.href}`]);
    }
  });
});

describe('the list of networks structured data', () => {
  it('names the list and where it sits: the home page, then the list', () => {
    const graph = networksStructuredData('https://builtiz.com', networkPages())['@graph'] as Record<string, unknown>[];
    expect(graph.find((node) => node['@type'] === 'CollectionPage')).toMatchObject({
      url: 'https://builtiz.com/networks',
      mainEntity: {
        '@type': 'ItemList',
        itemListElement: networkPages().filter((page) => !page.inReview).map((page, i) => ({
          position: i + 1, name: page.name, url: `https://builtiz.com${page.href}`,
        })),
      },
    });
    const crumbs = (graph.find((node) => node['@type'] === 'BreadcrumbList')!.itemListElement as { item: string }[]).map((crumb) => crumb.item);
    expect(crumbs).toEqual(['https://builtiz.com/', 'https://builtiz.com/networks']);
  });
});

describe('the AI assistants structured data', () => {
  const crumbsOf = (graph: Record<string, unknown>[]) => (graph.find((node) => node['@type'] === 'BreadcrumbList')!.itemListElement as { item: string }[]).map((crumb) => crumb.item);

  it('names the list and where it sits: the home page, then the list', () => {
    const graph = assistantsStructuredData('https://builtiz.com', [{ id: 'claude', name: 'Claude' }])['@graph'] as Record<string, unknown>[];
    expect(graph.find((node) => node['@type'] === 'CollectionPage')).toMatchObject({ url: 'https://builtiz.com/assistants', name: 'Connect your AI assistant' });
    expect(crumbsOf(graph)).toEqual(['https://builtiz.com/', 'https://builtiz.com/assistants']);
  });

  it('describes the generic connection page even when no named guide is current', () => {
    const graph = assistantsStructuredData('https://builtiz.com', [])['@graph'] as Record<string, unknown>[];
    const page = graph.find((node) => node['@type'] === 'WebPage');
    expect(page).toMatchObject({ url: 'https://builtiz.com/assistants' });
    expect(page).not.toHaveProperty('mainEntity');
    expect(crumbsOf(graph)).toEqual(['https://builtiz.com/', 'https://builtiz.com/assistants']);
  });

  it('names an assistant\'s page by its heading, under the home page and the list', () => {
    const graph = assistantPageStructuredData('https://builtiz.com', { id: 'claude-code', name: 'Claude Code' })['@graph'] as Record<string, unknown>[];
    expect(graph.find((node) => node['@type'] === 'WebPage')).toMatchObject({ url: 'https://builtiz.com/assistants/claude-code', name: 'Builtiz in Claude Code' });
    expect(crumbsOf(graph)).toEqual(['https://builtiz.com/', 'https://builtiz.com/assistants', 'https://builtiz.com/assistants/claude-code']);
    expect(jsonLd(assistantPageStructuredData('https://builtiz.com', { id: 'x', name: '</script>' }))).not.toContain('</script>');
  });
});

describe('a free tool structured data', () => {
  it('names the tool as free, in any browser, and where it sits: the home page, then the tool', () => {
    const graph = toolStructuredData('https://builtiz.com', MASTODON_TOOL_HREF)['@graph'] as Record<string, unknown>[];
    expect(graph.find((node) => node['@type'] === 'WebApplication')).toMatchObject({
      url: 'https://builtiz.com/tools/mastodon-character-limit',
      name: SITE_SEO[MASTODON_TOOL_HREF].title,
      isAccessibleForFree: true,
      offers: { price: '0' },
    });
    const crumbs = (graph.find((node) => node['@type'] === 'BreadcrumbList')!.itemListElement as { item: string }[]).map((crumb) => crumb.item);
    expect(crumbs).toEqual(['https://builtiz.com/', 'https://builtiz.com/tools/mastodon-character-limit']);
  });
});
