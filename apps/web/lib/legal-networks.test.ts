import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { possessive } from './possessive';
import { HOSTED_NETWORKS } from './site-claims';
import { BUILT_NOT_OPEN } from './site-demo';

// A network people can connect on the hosted copy (live, or built before the landing page opens it) is covered by the
// privacy policy and the deletion page before anyone connects it (CLAUDE.md: a privacy page covers the data first).
const page = (name: string) => readFileSync(fileURLToPath(new URL(`../app/(site)/site/${name}/page.tsx`, import.meta.url)), 'utf8');

describe('the legal pages and the networks people can connect', () => {
  const connectable = NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network));

  it('name each connectable network in the privacy policy, with what Builtiz keeps', () => {
    const privacy = page('privacy');
    for (const network of connectable) expect(privacy, network).toContain(`${RULES[network].name}: your `);
  });

  it('say how to remove Builtiz on each connectable network', () => {
    const deletion = page('data-deletion');
    for (const network of connectable) expect(deletion, network).toMatch(new RegExp(`<li>${RULES[network].name}: in ${possessive(RULES[network].name)} settings`));
  });

  it('cover Mastodon, live on the hosted copy since 28 Nov 2026', () => {
    expect(connectable).toContain('mastodon');
  });

  it('cover X, built and connectable on the hosted copy once its app values are set, before the landing page opens it', () => {
    expect(connectable).toContain('x');
  });
});
