/**
 * The structured data of the home page (JSON-LD, docs/site-guide.md "Search fields"): who Builtiz is (Organization)
 * and what it is (SoftwareApplication). True claims only, from lib/site-claims.ts: no ratings or reviews, and no
 * price or offer until the pricing page exists. No person is named (the 25 Nov rule: "Builtiz" only).
 */
import { CONTACT_EMAIL, liveNetworks } from './site-claims';
import { SITE_NAME, SITE_SEO } from './site-seo';

export function homeStructuredData(origin: string): Record<string, unknown> {
  const organization = `${origin}/#organization`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organization,
        name: SITE_NAME,
        url: `${origin}/`,
        logo: `${origin}/icon.svg`,
        email: CONTACT_EMAIL,
      },
      {
        '@type': 'SoftwareApplication',
        name: SITE_NAME,
        url: `${origin}/`,
        description: SITE_SEO['/'].description,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        publisher: { '@id': organization },
        // What Builtiz does on each network people can use today, in the same words as the page's claims.
        featureList: liveNetworks().map((network) => network.line),
      },
    ],
  };
}

/** The data as a script's text, with `<` escaped so no text in it can end the script early. */
export function jsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
