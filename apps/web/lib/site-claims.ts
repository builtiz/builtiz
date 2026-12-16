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
 * Each network's state on the hosted copy. `live`: anyone with an account can connect it there. `review`: built, and
 * the network is reviewing Builtiz; its page and the legal pages are public so the network's reviewer can read them,
 * and every page that names it says it is in review, never open (the founder, 14 Dec 2026: decision 1A). Only accounts
 * the network lets in while it reviews (`<NETWORK>_OFFERED=accounts`) can connect it. `hidden`: not named on the public
 * pages yet (a built one may already be connectable there: `BUILT_NOT_OPEN` in lib/site-demo.ts, which the privacy
 * policy and the deletion page cover). Opening a network in review is this line set to `live`, with its `_OFFERED` on.
 * Typed over every network, so a network added to the registry does not build until it has a state here.
 */
export type HostedState = 'live' | 'review' | 'hidden';

export const HOSTED_NETWORKS: Record<Network, HostedState> = {
  // Connected and posting on the hosted copy since 23 Nov 2026.
  bluesky: 'live',
  // Posting keys on the hosted copy and the live check passed on the real LinkedIn, 26 Nov 2026.
  linkedin: 'live',
  // Built in #46; posting keys on the hosted copy and the live check passed on the real X, 29 Nov 2026.
  x: 'live',
  // Connectable on the hosted copy since #45, and the live check passed on mastodon.social, 28 Nov 2026.
  mastodon: 'live',
  // Built in #44 and shown as soon (`BUILT_NOT_OPEN`). Its live check ran on real Threads on 29 Nov 2026 (the sign-in
  // and the limits read as expected; its one publish was refused, which #51 fixed), and Builtiz's own account connects
  // it in Meta's tester mode. Live once Meta's App Review passes (docs/PROGRESS.md, docs/connectors.md).
  threads: 'hidden',
  // Built in #92; the live check passed on the hosted copy with a private channel, 8 Dec 2026 (docs/connectors.md).
  telegram: 'live',
  // Built in #96; the live check passed on the hosted copy with a real server, 8 Dec 2026 (docs/connectors.md).
  discord: 'live',
  // Built in #171 and after; Builtiz is getting ready to ask Google to check its use of YouTube (`REVIEW_NOT_ASKED`). Its page, the legal pages and the review
  // pack are public. Connect is offered per account (`YOUTUBE_OFFERED`: unset is off; `accounts` with
  // `YOUTUBE_ACCOUNTS` offers it to the accounts listed). The hosted copy's value is not recorded in this file.
  youtube: 'review',
  // Built in #181 and after, behind its gate per account (`TIKTOK_OFFERED`: unset is off; `accounts` with
  // `TIKTOK_ACCOUNTS` offers it to the accounts listed); a first photo post reached real TikTok on 15 Dec 2026
  // (docs/PROGRESS.md). Never named on the public pages until TikTok's review and the founder's go-ahead: the network
  // page, privacy lines and /networks row are connected pieces awaiting approval.
  tiktok: 'hidden',
  // Built in #193; Builtiz is getting ready to ask Meta for App Review (not submitted, 15 Dec 2026: `REVIEW_NOT_ASKED`).
  // Its page and the legal pages are public, for Meta's reviewer;
  // only the founder's account can connect it (`INSTAGRAM_OFFERED=accounts`).
  instagram: 'review',
};

/**
 * One sentence per network, said on its network page (lib/site-networks.ts; on the home page until 8 Dec 2026), only
 * while the network is `live` or in `review`. A network gets its line when it stops being `hidden`; a test checks none
 * is without.
 */
export const NETWORK_LINES: Partial<Record<Network, string>> = {
  bluesky: 'Builtiz posts to your Bluesky account. It counts the length of a post the way Bluesky does.',
  linkedin: 'Builtiz posts to your personal LinkedIn profile. It shows where LinkedIn cuts a long post.',
  x: 'Builtiz posts to your X account. It counts a post the way X does, each link as 23 characters.',
  mastodon: "Builtiz posts to your Mastodon account. It reads your account's own length limit and counts a post the way Mastodon does.",
  discord: 'Builtiz posts to the Discord channel you pick. It counts each emoji as 2, so a message it accepts is never too long there.',
  telegram: 'Builtiz posts to Telegram for you. It counts each emoji as 2, so a post it accepts is never too long there.',
  youtube: 'Builtiz uploads your video to your YouTube channel at your time. You choose its title and who can watch it.',
  instagram: 'Builtiz posts photos, carousels and Reels to your Instagram professional account. It counts your caption, tags and @names so a post it accepts is never too long there.',
};

/**
 * The order the site names networks in (decided 2 Dec 2026: X last, since X now markets its own "post once,
 * everywhere"). The registry's order (`NETWORKS`) is for code. Typed over every network, so a new one is placed here.
 * Every list of networks on the site reads it: the home page's names, rows and demo, /networks, the network pages
 * and the footer.
 */
export const SITE_NETWORK_ORDER = ['bluesky', 'mastodon', 'discord', 'linkedin', 'threads', 'instagram', 'telegram', 'tiktok', 'youtube', 'x'] as const satisfies readonly Network[];

/** The networks in review (`review`), in the site's order. */
export function reviewNetworks(): Network[] {
  return SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'review');
}

/** Who reviews Builtiz for a network, where it is not the network itself: Google, for YouTube; Meta, for Instagram. */
const REVIEWED_BY: Partial<Record<Network, string>> = { youtube: 'Google', instagram: 'Meta' };

/**
 * A network in `review` whose review Builtiz has not asked for yet: its pages say Builtiz is getting ready to ask,
 * never that the review is under way (Instagram: Meta's App Review is not submitted; YouTube: Google's project is still in Testing, so its check is not sent; 15 Dec 2026). Removed from here
 * the day the request is sent.
 */
const REVIEW_NOT_ASKED: ReadonlySet<Network> = new Set(['instagram', 'youtube']);

/** What a page says of a network in review, wherever it names one: never that it is open. */
export function reviewLine(network: Network): string {
  const name = RULES[network].name;
  const by = REVIEWED_BY[network] ?? name;
  if (REVIEW_NOT_ASKED.has(network)) return `${name} is not open yet. Builtiz is getting ready to ask ${by} to check how it uses ${name}. Until ${by} approves, only Builtiz's test accounts can connect ${name}.`;
  return `${name} is in review. Builtiz is asking ${by} to check how it uses ${name}. Until it approves, only Builtiz's test accounts can connect ${name}.`;
}

/** The short label of a network in review, on /networks: "In review.", or "Not open yet." before the review is asked for. */
export function reviewLabel(network: Network): string {
  return REVIEW_NOT_ASKED.has(network) ? 'Not open yet.' : 'In review.';
}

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
 * - `plansShown`: the pricing page is up, so the legal pages speak of plans and who sells them. It came before
 *   `billing` (Register 8 Dec 2026, 8): plans are shown first, and paid for once Builtiz opens.
 * - `repoPublic`: the code is public, so pages may link to it.
 */
export const FEATURES = {
  aiDrafting: false,
  billing: false,
  export: false,
  foundingOpen: false,
  inAppDelete: false,
  plansShown: true,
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
 * The source of each: the Calendar's drag, the schedule bar's Post now and unschedule, and the publishing engine's
 * tests and load test (each post once; a post Builtiz cannot confirm is checked before any second send).
 */
export const PRODUCT_LINES = {
  week: 'Every post is on a calendar. Drag a post to change its time.',
  once: 'Builtiz posts each post once, or marks it Failed.',
  /** Said only while every live network can be asked whether a post is there (`check: 'exact'`). */
  checks: 'When a network does not answer, Builtiz first checks whether the post is there. It sends the post again only when the post is not there.',
  failed: 'If a post fails, Builtiz says why, and you can try again.',
  promises: ['Builtiz never posts without your yes.', 'It never sends private messages for you.', "It never replies as you in other people's conversations."],
  /**
   * The home page's answer to "Will Builtiz post without asking?", beside its AI assistants (Register 13 Dec, 6): it
   * names the assistant you allowed, as /assistants does, so the promise above it stays true once one is connected.
   */
  asks: 'No. Builtiz posts only after you schedule a post, press Post now, or let an AI assistant you allowed schedule one. You can unschedule anything before it posts.',
} as const;

/**
 * That nobody can make an account yet, said wherever a page leads to one before launch: the home page's and pricing's
 * email sections, and under the header of every page whose steps need an account (`closedLine`). No date (the founder,
 * 13 Dec 2026).
 */
export const CLOSED_WORDS = 'Builtiz is not open to new accounts yet.';

/**
 * The line under a page's lead while new accounts are closed (Register 13 Dec, 5, which reverses 12 Dec, 8): that
 * Builtiz is not open yet, then "Leave your email" to the home page's form while its list is open. Drawn by one piece,
 * `ClosedLine`, on the AI assistant pages, the network pages, /networks and /assistants (the 13 Dec site audit: their
 * steps say "In Builtiz, open Social accounts"). Nothing once sign-ups open.
 */
export function closedLine({ prelaunch, emailList }: { prelaunch: boolean; emailList: boolean }): { words: string; email: boolean } | null {
  return prelaunch ? { words: CLOSED_WORDS, email: emailList } : null;
}

/**
 * The home page's own words, here so the copy check reads every sentence and a test can pin the claims (the 13 Dec site
 * audit found them typed in the page, out of both). Its numbers and network names come from the lists above.
 */
export const HOME_WORDS = {
  headline: 'Write once, shaped for each network.',
  subline: 'Type a post below. See how each network shows it: what fits, where it folds, and what is too long.',
  /** Before each free tool's name, beside the networks it is for (decided 9 Dec 2026), until the bar links them at 3. */
  freeTool: 'Free tool:',
  weekTitle: 'See your whole week.',
  weekCaption: 'The Calendar in Builtiz, with sample posts.',
  onceTitle: 'It posts once.',
  promisesTitle: 'What Builtiz will not do',
  questionsTitle: 'Questions',
  /** Asked only before launch; the answer offers the form below while the email list is open. */
  now: { q: 'Can I use Builtiz now?', withList: 'Not yet. Leave your email below, and Builtiz emails you when it opens.', withoutList: 'Not yet. New accounts open at launch.' },
  networksQ: 'Which networks does Builtiz post on?',
  asksQ: 'Will Builtiz post without asking?',
  /** True while the demo sends nothing: it runs on the composer's rules in the browser (site-claims.test.ts reads demo.tsx). */
  demo: { q: 'Is the demo saved anywhere?', a: 'No. The demo runs in your browser. Nothing you type in it is sent to Builtiz.' },
  cost: { q: 'What does Builtiz cost?', link: 'See the plans' },
  launchTitle: 'Get an email when Builtiz opens.',
  launchLine: CLOSED_WORDS,
  /** The sample posts beside "It posts once.", shown with the app's own state badges. */
  sample: {
    rows: [
      { when: 'Tomorrow, 9:05 AM', words: 'Builtiz now posts to Telegram channels and Discord channels', state: 'scheduled' },
      { when: 'Today, 4:30 PM', words: 'On Telegram and Discord, Builtiz counts each emoji as 2', state: 'checking' },
      { when: 'Today, 9:00 AM', words: 'Now one Allow is enough for an AI assistant to schedule', state: 'posted' },
    ],
    failedAt: 'Yesterday, 6:15 PM',
    refused: (network: string) => `${network} refused this post. Nothing was posted.`,
    tryAgain: (network: string) => `Try again on ${network}`,
    caption: 'Sample posts.',
    captionForReaders: 'Sample posts in Builtiz. One is scheduled, one is being checked, one is posted, and one failed.',
  },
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
