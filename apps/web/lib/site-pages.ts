/**
 * The site's own pages, kept apart from lib/site-claims.ts because this file imports nothing: next.config.ts loads
 * lib/site-host.ts, which reads `emailListOpen`, before the packages it would need are built.
 */

/**
 * The public pages that exist. The bar and the footer link only to these and to the network pages (`barLinks`,
 * `SiteFooter`), so no link ever leads to a missing page.
 * Each later page adds its line, at its own address on the site host, in the pull request that builds it.
 */
export const SITE_PAGES: { href: string; label: string; group: 'builtiz' | 'support' | 'tools' | 'legal' }[] = [
  // The plans and their prices (lib/site-pricing.ts): in the bar, the footer and the sitemap (Register 10 Dec 2026, 1 and 13).
  { href: '/pricing', label: 'Pricing', group: 'builtiz' },
  // Public help for people and directory reviewers, linked in the footer and sitemap.
  { href: '/support', label: 'Support', group: 'support' },
  { href: '/use-cases', label: 'Use cases', group: 'builtiz' },
  { href: '/tour', label: 'Product tour', group: 'builtiz' },
  { href: '/compare', label: 'Compare tools', group: 'builtiz' },
  { href: '/compare/postiz', label: 'Builtiz vs Postiz', group: 'builtiz' },
  { href: '/compare/buffer', label: 'Builtiz vs Buffer', group: 'builtiz' },
  { href: '/tools/social-post-checker', label: 'Character counter', group: 'tools' },
  { href: '/tools/social-image-checker', label: 'Image checker', group: 'tools' },
  { href: '/tools/social-link-checker', label: 'Link length checker', group: 'tools' },
  { href: '/tools/social-media-bio-generator', label: 'Social media bio generator', group: 'tools' },
  { href: '/tools/mastodon-character-limit', label: 'Mastodon character limit', group: 'tools' },
  { href: '/tools/claude-launch-post-skill', label: 'Launch post skill for Claude', group: 'tools' },
  { href: '/privacy', label: 'Privacy policy', group: 'legal' },
  { href: '/data-deletion', label: 'Delete your data', group: 'legal' },
  { href: '/terms', label: 'Terms of service', group: 'legal' },
  { href: '/refunds', label: 'Refund policy', group: 'legal' },
];

/** The privacy page's address on the site host. */
export const PRIVACY_HREF = '/privacy';

/**
 * Whether "Email me at launch" takes addresses: only once the privacy page exists (decided 25 Nov, held to on 26 Nov
 * when the site went live). Without it the home page shows no form and no button to it, and the proxy passes on no
 * call that saves an address (lib/proxy-rules.ts, lib/site-host.ts). The privacy page opened it on 26 Nov 2026.
 */
export function emailListOpen(pages: ReadonlyArray<{ href: string }> = SITE_PAGES): boolean {
  return pages.some((page) => page.href === PRIVACY_HREF);
}
