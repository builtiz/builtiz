import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { possessive } from './possessive';
import { HOSTED_NETWORKS } from './site-claims';
import { connectableBeforeOpen } from './site-demo';

// A network people can connect on the hosted copy (live, or built before the landing page opens it) is covered by the
// privacy policy and the deletion page before anyone connects it (CLAUDE.md: a privacy page covers the data first).
const page = (name: string) => readFileSync(fileURLToPath(new URL(`../app/(site)/site/${name}/page.tsx`, import.meta.url)), 'utf8');

describe('the legal pages and the networks people can connect', () => {
  // A network in review is connectable by the accounts its network lets in, and its reviewer reads these pages.
  const connectable = NETWORKS.filter((network) => HOSTED_NETWORKS[network] !== 'hidden' || connectableBeforeOpen(network));

  it('name each connectable network in the privacy policy, with what Builtiz keeps', () => {
    const privacy = page('privacy');
    for (const network of connectable) expect(privacy, network).toContain(`${RULES[network].name}: your `);
  });

  it('say how to remove Builtiz on each connectable network', () => {
    const deletion = page('data-deletion');
    // YouTube's is Google's page, not YouTube's settings: Google holds the sign-in (Developer Policies, III.A.2.i).
    // Instagram's is Meta Business: the sign-in belongs to the business portfolio, not to the Instagram app.
    for (const network of connectable.filter((one) => one !== 'youtube' && one !== 'instagram')) expect(deletion, network).toMatch(new RegExp(`<li>${RULES[network].name}: in ${possessive(RULES[network].name)} settings`));
  });

  it("cover YouTube in review the way YouTube's Developer Policies ask (III.A, III.D.2, read 14 Dec 2026)", () => {
    expect(connectable).toContain('youtube');
    const privacy = page('privacy');
    for (const needed of ['YouTube API Services', 'https://www.youtube.com/t/terms', 'https://www.google.com/policies/privacy', 'https://security.google.com/settings/security/permissions', 'Google API Services User Data Policy', 'Limited Use requirements']) {
      expect(privacy, needed).toContain(needed);
    }
    expect(page('terms')).toContain('https://www.youtube.com/t/terms');
    expect(page('terms')).toContain('you agree to be bound by the');
    const deletion = page('data-deletion');
    expect(deletion).toContain('https://security.google.com/settings/security/permissions');
    expect(deletion).toContain('does not change anything on YouTube');
  });

  it('cover Instagram in review: removing Builtiz in Meta Business, and the terms people agree to', () => {
    expect(connectable).toContain('instagram');
    expect(page('data-deletion')).toContain('https://business.facebook.com/settings/connected-apps');
    expect(page('privacy')).toContain('"Connected apps"');
    expect(page('terms')).toContain("Instagram's Terms of Use");
  });

  it('say on each legal page that a network in review is not open, with the line its own page shows (15 Dec 2026)', () => {
    for (const name of ['privacy', 'terms', 'data-deletion']) expect(page(name), name).toContain('reviewNetworks().map(reviewLine)');
  });

  it('cover Mastodon, live on the hosted copy since 28 Nov 2026', () => {
    expect(connectable).toContain('mastodon');
  });

  it('cover X, live on the hosted copy since 29 Nov 2026', () => {
    expect(connectable).toContain('x');
  });

  it('cover Discord before anyone can connect it, while the demo leaves it out', () => {
    expect(connectable).toContain('discord');
  });
});
