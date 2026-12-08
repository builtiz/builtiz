/**
 * What the public pages may say, from one place. A page says only what is true the day it is built: a sentence,
 * a section or a link whose claim is false here is not drawn, and nothing says "coming soon" instead.
 *
 * One exception, decided 26 Nov 2026 with the landing page's structure: the demo shows every network Builtiz has
 * rules for, and marks one that is not `live` here with "Soon in Builtiz" (lib/site-demo.ts). Nothing else says soon.
 *
 * Every later public page reads this module. To make a claim true, change its line here in the same pull request
 * that makes it true.
 */

import { RULES, type Network } from '@builtiz/connectors/rules';

export { phaseFrom, phaseMismatch, type Phase } from './site-phase';

/**
 * Each network's state on the hosted copy. `live`: anyone with an account can connect it there. `testers`: only
 * people the network lets in while it reviews Builtiz. `hidden`: not named as open on the public pages yet (a built one may already be
 * connectable there: `BUILT_NOT_OPEN` in lib/site-demo.ts, which the privacy policy and the deletion page cover).
 * Typed over every network, so a network added to the registry does not build until it has a state here.
 */
export type HostedState = 'live' | 'testers' | 'hidden';

export const HOSTED_NETWORKS: Record<Network, HostedState> = {
  // Connected and posting on the hosted copy since 23 Nov 2026.
  bluesky: 'live',
  // Posting keys on the hosted copy and the live check passed on the real LinkedIn, 26 Nov 2026.
  linkedin: 'live',
  // Built in #46; posting keys on the hosted copy and the live check passed on the real X, 29 Nov 2026.
  x: 'live',
  // Connectable on the hosted copy since #45, and the live check passed on mastodon.social, 28 Nov 2026.
  mastodon: 'live',
  // Built in #44 and shown as soon (`BUILT_NOT_OPEN`); live once Builtiz's Meta app passes its live check.
  threads: 'hidden',
  // Built in #92; the live check passed on the hosted copy with a private channel, 8 Dec 2026 (docs/connectors.md).
  telegram: 'live',
  // Built in #96; the live check passed on the hosted copy with a real server, 8 Dec 2026 (docs/connectors.md).
  discord: 'live',
};

/**
 * One sentence per network, said on its network page (lib/site-networks.ts; on the home page until 8 Dec 2026), only
 * while the network is `live`. A network gets its line when it stops being `hidden`; a test checks none is without.
 */
export const NETWORK_LINES: Partial<Record<Network, string>> = {
  bluesky: 'Builtiz posts to your Bluesky account. It counts the length of a post the way Bluesky does.',
  linkedin: 'Builtiz posts to your personal LinkedIn profile. It shows where LinkedIn cuts a long post.',
  x: 'Builtiz posts to your X account. It counts a post the way X does, each link as 23 characters.',
  mastodon: "Builtiz posts to your Mastodon account. It reads your account's own length limit and counts a post the way Mastodon does.",
  discord: 'Builtiz posts to the Discord channel you pick. It counts each emoji as 2, so a message it accepts is never too long there.',
  telegram: 'Builtiz posts to Telegram for you. It counts each emoji as 2, so a post it accepts is never too long there.',
};

/**
 * The order the site names networks in (decided 2 Dec 2026: X last, since X now markets its own "post once,
 * everywhere"). The registry's order (`NETWORKS`) is for code. Typed over every network, so a new one is placed here.
 * Every list of networks on the site reads it: the home page's names, rows and demo, /networks, the network pages
 * and the footer.
 */
export const SITE_NETWORK_ORDER = ['bluesky', 'mastodon', 'discord', 'linkedin', 'threads', 'telegram', 'x'] as const satisfies readonly Network[];

/** The networks people can use on the hosted copy, each with its name and its line, in the site's order. */
export function liveNetworks(): { network: Network; name: string; line: string }[] {
  return SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live').map((network) => ({
    network,
    name: RULES[network].name,
    line: NETWORK_LINES[network] ?? '',
  }));
}

/** The names of the networks people can use on the hosted copy, in the site's order. */
export function liveNetworkNames(): string[] {
  return liveNetworks().map((network) => network.name);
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
 * What Builtiz counts in the app, and never sends, said the same on the privacy policy, the deletion page and in
 * Settings (decided 2 Dec 2026; the deletion words 4 Dec 2026). Counting runs only where `POSTHOG_KEY` is set.
 */
export const COUNTING_LINES = {
  never: 'What Builtiz counts never includes what you write: no drafts, posts, titles, links, handles or names. Nor your email address, IP address, browser or device.',
  deleted: 'With your account: what PostHog holds about how you used the app.',
  backups: "Copies in PostHog's backups, which expire within 30 days.",
} as const;

// The site's pages and whether the email list is open live in lib/site-pages.ts, which imports nothing, so
// next.config.ts and the host plan can read them without the network rules.
export { emailListOpen, PRIVACY_HREF, SITE_PAGES } from './site-pages';

/**
 * What the home page says Builtiz does, each true on the hosted copy today and kept here so a page never says more.
 * The source of each: the composer's counters and previews (lib/network-words.ts), own words per network (25 Nov),
 * the schedule bar's next open time and Post now, the Calendar's drag, and the publishing engine's tests and load
 * test (each post once; a post Builtiz cannot confirm is checked before any second send).
 */
export const PRODUCT_LINES = {
  audience: 'Builtiz is for one person who ships a product and posts about it.',
  counts: 'Builtiz counts the length of your post the way each network does. It shows the post close to how it will look there, before anything is posted.',
  ownWords: 'When a post is too long for one network, write a shorter version for that network. The other networks keep the shared words.',
  time: 'Builtiz suggests your next open time. Schedule the post, or post it now.',
  week: 'Every post is on a calendar. Drag a post to change its time.',
  once: 'Builtiz posts each post once, or marks it Failed.',
  /** Said only while every live network can be asked whether a post is there (`check: 'exact'`). */
  checks: 'When a network does not answer, Builtiz first checks whether the post is there. It sends the post again only when the post is not there.',
  failed: 'If a post fails, Builtiz says why, and you can try again.',
  promises: ['Builtiz never posts without your yes.', 'It never sends private messages for you.', "It never replies as you in other people's conversations."],
  asks: 'No. Builtiz posts only after you schedule a post or press Post now. You can unschedule a post until it posts.',
} as const;

/**
 * The publishing engine's load test, as measured (docs/load-test.md, "The v1 queue core"): the burst run of 22 Nov
 * 2026, against a stand-in network on one development machine, with no social account. Quoted as measured, with its
 * date and what it did not cover (the doc's "What this test does not prove"); the repeat on the hosted copy is still
 * open, so nothing here speaks of it. A newer run changes these numbers, the date and the caveats together.
 */
const LOAD_TEST_RUN = { measuredOn: '22 Nov 2026', posts: 500, latestSeconds: 1.03 } as const;

/** What the run did not cover, said beside its numbers: one computer, and posts that went to no real social account. */
export const LOAD_TEST_CAVEATS = { machine: 'on one computer', account: 'with no real social account' } as const;

export const LOAD_TEST = {
  ...LOAD_TEST_RUN,
  line: `Tested ${LOAD_TEST_CAVEATS.machine} on ${LOAD_TEST_RUN.measuredOn}, against a stand-in network and ${LOAD_TEST_CAVEATS.account}: ${LOAD_TEST_RUN.posts} posts due in the same minute. None was sent twice, and the latest was posted ${LOAD_TEST_RUN.latestSeconds} seconds after its time.`,
} as const;

/** The networks Builtiz posts on, as the questions say it: one whole sentence. */
export function networksAnswer(live: string[]): string {
  return `Builtiz posts your words on ${networksSentence(live)} at the time you choose.`;
}

/** The networks built but not open yet, as one whole sentence, or null when there are none. */
export function soonAnswer(soon: string[]): string | null {
  if (soon.length === 0) return null;
  if (soon.length === 1) return `${soon[0]} is built and opens soon.`;
  return `${networksSentence(soon)} are built and open soon.`;
}

/** Where people write to Builtiz. Said only on the hosted copy's public pages. */
export const CONTACT_EMAIL = 'hello@builtiz.com';

/** Where people write about their data: the privacy policy, deletion requests and their rights. */
export const PRIVACY_EMAIL = 'privacy@builtiz.com';

/**
 * The ways to sign in on the hosted copy besides email and password, as the privacy policy names them. Read from
 * the hosted API's sign-in options (26 Nov 2026: Google and GitHub). A way added there is added here too.
 */
export const HOSTED_SIGN_IN = ['Google', 'GitHub'] as const;
