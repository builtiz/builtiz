import { describe, expect, it } from 'vitest';
import { legalFooter, legalLinks } from './legal-links';
import { siteAddress } from './site-host';

describe('legal links in the app', () => {
  it('point at the public site on a copy that has one', () => {
    expect(legalLinks('https://builtiz.com')).toEqual({
      terms: 'https://builtiz.com/terms',
      privacy: 'https://builtiz.com/privacy',
      refunds: 'https://builtiz.com/refunds',
      pricing: 'https://builtiz.com/pricing',
    });
  });

  it('lists the four pages under the sign-in card, in one order', () => {
    expect(legalFooter(legalLinks('https://builtiz.com'))).toEqual([
      { label: 'Pricing', href: 'https://builtiz.com/pricing' },
      { label: 'Terms', href: 'https://builtiz.com/terms' },
      { label: 'Privacy', href: 'https://builtiz.com/privacy' },
      { label: 'Refunds', href: 'https://builtiz.com/refunds' },
    ]);
    expect(legalFooter(null)).toEqual([]);
  });

  it('are not drawn on a copy without public pages', () => {
    expect(legalLinks('')).toBeNull();
    expect(legalLinks(undefined)).toBeNull();
  });

  it("take the site's address from SITE_HOST with the app's scheme, keeping a port", () => {
    expect(siteAddress({ SITE_HOST: 'builtiz.com', APP_URL: 'https://app.builtiz.com' })).toBe('https://builtiz.com');
    expect(siteAddress({ SITE_HOST: 'builtiz.localhost:3590', APP_URL: 'http://localhost:3590' })).toBe('http://builtiz.localhost:3590');
    expect(siteAddress({})).toBeNull();
  });
});
