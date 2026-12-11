/**
 * Where the app links the public pages a person may want before signing in: the site's address, built in by
 * next.config.ts (`BUILTIZ_SITE_URL`). `null` on a copy without public pages (a self-hosted copy), which then draws
 * no link to them.
 */
export interface LegalLinks {
  terms: string;
  privacy: string;
  refunds: string;
  pricing: string;
}

export function legalLinks(site: string | undefined = process.env.BUILTIZ_SITE_URL): LegalLinks | null {
  if (!site) return null;
  return { terms: `${site}/terms`, privacy: `${site}/privacy`, refunds: `${site}/refunds`, pricing: `${site}/pricing` };
}

/**
 * The quiet row of links under the sign-in card, shown whether or not sign-ups are open (decided 11 Dec 2026): what
 * Builtiz costs and its rules are one press away from the door of the app. Empty on a copy without public pages.
 */
export function legalFooter(legal: LegalLinks | null = legalLinks()): { label: string; href: string }[] {
  if (!legal) return [];
  return [
    { label: 'Pricing', href: legal.pricing },
    { label: 'Terms', href: legal.terms },
    { label: 'Privacy', href: legal.privacy },
    { label: 'Refunds', href: legal.refunds },
  ];
}
