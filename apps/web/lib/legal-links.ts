/**
 * Where the app links the public legal pages: the site's address, built in by next.config.ts (`BUILTIZ_SITE_URL`).
 * `null` on a copy without public pages (a self-hosted copy), which then draws no link to them.
 */
export interface LegalLinks {
  terms: string;
  privacy: string;
}

export function legalLinks(site: string | undefined = process.env.BUILTIZ_SITE_URL): LegalLinks | null {
  if (!site) return null;
  return { terms: `${site}/terms`, privacy: `${site}/privacy` };
}
