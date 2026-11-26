/**
 * What the public pages may say, from one place. A page says only what is true the day it is built: a sentence,
 * a section or a link whose claim is false here is not drawn, and nothing says "coming soon" instead.
 *
 * Every later public page reads this module. To make a claim true, change its line here in the same pull request
 * that makes it true.
 */

import { NETWORKS, RULES, type Network } from '@builtiz/connectors/rules';

export { phaseFrom, phaseMismatch, type Phase } from './site-phase';

/**
 * Each network's state on the hosted copy. `live`: anyone with an account can connect it there. `testers`: only
 * people the network lets in while it reviews Builtiz. `hidden`: not offered on the hosted copy yet.
 * Typed over every network, so a network added to the registry does not build until it has a state here.
 */
export type HostedState = 'live' | 'testers' | 'hidden';

export const HOSTED_NETWORKS: Record<Network, HostedState> = {
  // Connected and posting on the hosted copy since 23 Nov 2026.
  bluesky: 'live',
  // Built and tried on the real LinkedIn, but its posting keys are not on the hosted copy yet (PROGRESS, Next).
  linkedin: 'hidden',
  // In the registry since the shared base (26 Nov 2026); each is offered only once its own connector is built.
  x: 'hidden',
  mastodon: 'hidden',
  threads: 'hidden',
};

/**
 * One sentence per network on the home page, said only while the network is `live`. A network gets its line when it
 * stops being `hidden`; a test checks that none is shown without one.
 */
export const NETWORK_LINES: Partial<Record<Network, string>> = {
  bluesky: 'Builtiz posts to your Bluesky account. It counts the length of a post the way Bluesky does.',
  linkedin: 'Builtiz posts to your personal LinkedIn profile. It shows where LinkedIn cuts a long post.',
};

/** The networks people can use on the hosted copy, each with its name and its line, in the registry's order. */
export function liveNetworks(): { network: Network; name: string; line: string }[] {
  return NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live').map((network) => ({
    network,
    name: RULES[network].name,
    line: NETWORK_LINES[network] ?? '',
  }));
}

/** The names of the networks people can use on the hosted copy, in the registry's order. */
export function liveNetworkNames(): string[] {
  return NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live').map((network) => RULES[network].name);
}

/** "Bluesky", "Bluesky and LinkedIn", "Bluesky, LinkedIn and X". */
export function networksSentence(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Features a page may name, each `true` only once it works on the hosted copy.
 * - `aiDrafting`: drafts written from what was shipped, in the person's voice (the second headline).
 * - `billing`: plans can be paid for, and cancelled, in Settings.
 * - `export`: a person can download their data.
 * - `foundingOpen`: the founding-member price is still offered.
 * - `inAppDelete`: an account is deleted from Settings, not by email.
 * - `repoPublic`: the code is public, so pages may link to it.
 */
export const FEATURES = {
  aiDrafting: false,
  billing: false,
  export: false,
  foundingOpen: false,
  inAppDelete: false,
  repoPublic: false,
} as const;

/**
 * The public pages that exist. The bar and the footer link only to these, so no link ever leads to a missing page.
 * Each later page adds its line, at its own address on the site host, in the pull request that builds it.
 */
export const SITE_PAGES: { href: string; label: string; group: 'builtiz' | 'legal' }[] = [];

/** Where people write to Builtiz. Said only on the hosted copy's public pages. */
export const CONTACT_EMAIL = 'hello@builtiz.com';
