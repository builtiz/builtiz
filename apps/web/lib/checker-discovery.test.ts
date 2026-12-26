import { describe, expect, it } from 'vitest';
import { scenarios } from './publishing-scenarios';
import { exampleCollection, toolStructuredData } from './site-structured-data';
import { pageMetadata, siteMap } from './site-map';
import { SITE_SEO } from './site-seo';

const origin = 'https://builtiz.com';

describe('public examples and tools', () => {
  it('links each list item to a unique editable example in the order shown', () => {
    const data = exampleCollection(origin, scenarios);
    expect(data.mainEntity.numberOfItems).toBe(6);
    expect(data.mainEntity.itemListElement).toEqual(scenarios.map((example, i) => ({
      '@type': 'ListItem', name: example.title, position: i + 1, url: `${origin}/use-cases#${example.id}`,
    })));
    expect(new Set(scenarios.map(({ id }) => id)).size).toBe(scenarios.length);
    expect(siteMap().filter((page) => page.href === '/use-cases')).toHaveLength(1);
  });

  for (const href of ['/tools/social-image-checker', '/tools/social-link-checker', '/tools/social-post-checker'] as const) {
    it(`lists ${href} once and describes the free tool on its own page`, () => {
      expect(siteMap().filter((page) => page.href === href && page.group === 'tools')).toHaveLength(1);
      expect(pageMetadata(href).description).toEqual(SITE_SEO[href].description);
      const data = toolStructuredData(origin, href);
      expect(data['@graph']).toContainEqual(expect.objectContaining({
        '@type': 'WebApplication', isAccessibleForFree: true,
        url: origin + href, name: SITE_SEO[href].title, description: SITE_SEO[href].description,
      }));
    });
  }
});
