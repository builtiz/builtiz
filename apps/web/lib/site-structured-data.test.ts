import { describe, expect, it } from 'vitest';
import { CONTACT_EMAIL, liveNetworks, NETWORK_LINES } from './site-claims';
import { homeStructuredData, jsonLd } from './site-structured-data';

const data = homeStructuredData('https://builtiz.com');
const graph = data['@graph'] as Record<string, unknown>[];
const byType = (type: string) => graph.find((node) => node['@type'] === type)!;

describe('the home page structured data', () => {
  it('says who Builtiz is and what it is, at the site\'s own address', () => {
    expect(byType('Organization')).toMatchObject({ name: 'Builtiz', url: 'https://builtiz.com/', email: CONTACT_EMAIL });
    expect(byType('SoftwareApplication')).toMatchObject({ name: 'Builtiz', url: 'https://builtiz.com/', publisher: { '@id': 'https://builtiz.com/#organization' } });
    expect(JSON.stringify(data)).not.toContain('/site/');
  });

  it('claims nothing that is not true today: no ratings, reviews, prices or offers, no person', () => {
    const text = JSON.stringify(data);
    for (const field of ['aggregateRating', 'review', 'offers', 'price', 'founder', 'author', 'Person', 'sameAs']) {
      expect(text).not.toContain(`"${field}`);
    }
  });

  it('lists only the networks people can use, in the page\'s own words', () => {
    const features = byType('SoftwareApplication').featureList as string[];
    expect(features).toEqual(liveNetworks().map((network) => network.line));
    for (const line of features) expect(Object.values(NETWORK_LINES)).toContain(line);
  });

  it('cannot end its script early', () => {
    expect(jsonLd({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });
});
