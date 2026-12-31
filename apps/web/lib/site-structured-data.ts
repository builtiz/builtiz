/**
 * The structured data of the home page (JSON-LD, docs/site-guide.md "Search fields"): who Builtiz is (Organization)
 * and the site (WebSite). True claims only: no ratings or reviews, and no SoftwareApplication until the pricing page
 * exists, since Google reads one without an offer or a rating as invalid. No person is named (the 25 Nov rule:
 * "Builtiz" only).
 */
import { ASSISTANTS_HREF, ASSISTANTS_WORDS, assistantHref, type Assistant } from './site-assistants';
import { CONTACT_EMAIL } from './site-claims';
import { NETWORKS_HREF, type ShownNetworkPage } from './site-networks';
import { assistantSeo, SITE_NAME, SITE_SEO, type SitePath } from './site-seo';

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
        // A PNG, which every search engine reads (an SVG logo is not), served on the site's host (lib/site-host.ts).
        logo: { '@type': 'ImageObject', url: `${origin}${LOGO.url}`, width: LOGO.size, height: LOGO.size },
        email: CONTACT_EMAIL,
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: SITE_NAME,
        url: `${origin}/`,
        description: SITE_SEO['/'].description,
        inLanguage: 'en',
        publisher: { '@id': organization },
      },
    ],
  };
}

/** The logo search engines show: the icon as a PNG, app/apple-icon.png. */
export const LOGO = { url: '/apple-icon.png', size: 180 } as const;

/**
 * The AI assistant guide's structured data: a collection when named guides are available, otherwise a single WebPage, and
 * where it sits (BreadcrumbList): the home page, then the list (docs/site-guide.md, "AI assistants").
 */
export function assistantsStructuredData(origin: string, guides: readonly Pick<Assistant, 'id' | 'name'>[]): Record<string, unknown> {
  const url = `${origin}${ASSISTANTS_HREF}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': guides.length ? 'CollectionPage' : 'WebPage', '@id': url, url, name: ASSISTANTS_WORDS.title,
        description: SITE_SEO[ASSISTANTS_HREF].description,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` },
        ...(guides.length ? {
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: guides.map((guide, index) => ({
              '@type': 'ListItem', position: index + 1, name: guide.name, url: `${origin}${assistantHref(guide)}`,
            })),
          },
        } : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'AI assistants', item: url },
        ],
      },
    ],
  };
}

/**
 * An AI assistant's page's structured data: the page itself (WebPage, named by its h1 and described by its search
 * fields) and where it sits (BreadcrumbList): the home page, the list of assistants, then this page.
 */
export function assistantPageStructuredData(origin: string, assistant: Pick<Assistant, 'id' | 'name'>, heading = `Builtiz in ${assistant.name}`): Record<string, unknown> {
  const url = `${origin}${assistantHref(assistant)}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': url, url, name: heading, description: assistantSeo(assistant.name).description, isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` } },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'AI assistants', item: `${origin}${ASSISTANTS_HREF}` },
          { '@type': 'ListItem', position: 3, name: assistant.name, item: url },
        ],
      },
    ],
  };
}

/**
 * A network page's structured data: the page itself (WebPage) and where it sits (BreadcrumbList): the home page,
 * the list of networks, then this page.
 */
export function networkPageStructuredData(origin: string, page: Pick<ShownNetworkPage, 'href' | 'name' | 'title'>): Record<string, unknown> {
  const url = `${origin}${page.href}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: page.title,
        description: SITE_SEO[page.href as SitePath]?.description,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Networks', item: `${origin}${NETWORKS_HREF}` },
          { '@type': 'ListItem', position: 3, name: page.name, item: url },
        ],
      },
    ],
  };
}

/** The list of networks' structured data: the page (CollectionPage) and where it sits (BreadcrumbList). */
export function networksStructuredData(origin: string, pages: readonly ShownNetworkPage[]): Record<string, unknown> {
  const url = `${origin}${NETWORKS_HREF}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage', '@id': url, url, name: 'Where Builtiz posts', description: SITE_SEO['/networks'].description,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` },
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: pages.filter((page) => !page.inReview).map((page, i) => ({
            '@type': 'ListItem', position: i + 1, name: page.name, url: `${origin}${page.href}`,
          })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Networks', item: url },
        ],
      },
    ],
  };
}

/**
 * The pricing page's structured data: the page (WebPage) and where it sits (BreadcrumbList). No offers: a price in
 * structured data says it can be bought, so they join with `FEATURES.billing` (docs/site-guide.md, "Pricing").
 */
export function pricingStructuredData(origin: string): Record<string, unknown> {
  const url = `${origin}/pricing`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': url, url, name: 'Pricing', description: SITE_SEO['/pricing'].description, isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` } },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'Pricing', item: url },
        ],
      },
    ],
  };
}

/** The docs' list, a guide in it, or the changelog: the page and where it sits (docs/site-guide.md, "Docs" and "Changelog"). */
export function docsStructuredData(origin: string, href: '/docs' | '/docs/self-host' | '/changelog', name: string, checkedOn: string): Record<string, unknown> {
  const url = `${origin}${href}`;
  const isPartOf = { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` };
  const trail = [{ name: SITE_NAME, item: `${origin}/` }, ...(href === '/docs/self-host' ? [{ name: 'Docs', item: `${origin}/docs` }] : []), { name, item: url }];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        ...(href === '/docs/self-host' ? { '@type': 'TechArticle', headline: name, dateModified: checkedOn } : { '@type': href === '/docs' ? 'CollectionPage' : 'WebPage', name }),
        '@id': url,
        url,
        description: SITE_SEO[href].description,
        isPartOf,
      },
      { '@type': 'BreadcrumbList', itemListElement: trail.map((one, index) => ({ '@type': 'ListItem', position: index + 1, ...one })) },
    ],
  };
}

/**
 * A free tool's structured data: the tool itself (WebApplication, free, in any browser) and where it sits
 * (BreadcrumbList): the home page, then the tool. Its name and description are its search fields (lib/site-seo.ts).
 */
export function toolStructuredData(origin: string, href: SitePath): Record<string, unknown> {
  const url = `${origin}${href}`;
  const seo = SITE_SEO[href];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': url,
        url,
        name: seo.title,
        description: seo.description,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${origin}/` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: seo.title, item: url },
        ],
      },
    ],
  };
}

/** The data as a script's text, with `<` escaped so no text in it can end the script early. */
export function jsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** Each example is a section of the collection. Its public anchor opens the two sample posts. */
export function exampleCollection(origin: string, scenarios: readonly { id: string; title: string }[]) {
  const url = origin + '/use-cases';
  const seo = SITE_SEO['/use-cases'];
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    url,
    name: seo.title,
    description: seo.description,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: origin + '/' },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: scenarios.length,
      itemListElement: scenarios.map(({ id, title }, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: title,
        url: url + '#' + id,
      })),
    },
  };
}
