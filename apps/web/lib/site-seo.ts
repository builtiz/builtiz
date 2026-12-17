/**
 * The search fields of every public page (docs/site-guide.md, "Search fields"): its title, its description, its one
 * address, and the link-card tags built from them. A page reads its metadata from `pageMetadata` (lib/site-map.ts),
 * which finds its words here through the one list of pages, so a test (site-seo.test.ts) reads every page's words in
 * one place. Imports nothing from the app; the live networks come from lib/site-claims.ts.
 *
 * The link card's image is the brand kit's link preview (7 Dec 2026), public/brand/link-preview.png, one for every
 * page; the site host serves /brand/ as it is (lib/site-host.ts `isBrandFile`). The X card is the large kind
 * (`summary_large_image`), which shows it.
 */
import type { Metadata } from 'next';
import { liveNetworkNames, networksSentence } from './site-claims';
import { NETWORK_PAGES, stepCount } from './site-networks';
import { planNames } from './site-pricing';

export const SITE_NAME = 'Builtiz';

/** "3 steps": how many steps a network page lists, so a description never says a number its page does not show. */
function connectSteps(network: keyof typeof NETWORK_PAGES): string {
  return stepCount(NETWORK_PAGES[network]?.steps.length ?? 0);
}

/**
 * The template every public page's title goes through, set for the site in app/(site)/layout.tsx, but for a title that
 * names Builtiz already (`setWhole`). (The app's own screens keep theirs in app/layout.tsx, which the site pictures'
 * check hashes: scripts/check-captures.mjs.)
 */
export const TITLE_TEMPLATE = `%s, ${SITE_NAME}`;

/** Where search results usually cut a title and a description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

export interface PageSeo {
  /** The page's own words; the template adds ", Builtiz" unless they name Builtiz. The home page's is set whole (`whole`). */
  title: string;
  whole?: boolean;
  description: string;
}

/** Every public page, by its address on the site host. A page that is not here has no metadata to read. */
export const SITE_SEO = {
  '/': {
    title: 'Builtiz: the post scheduler for solo builders',
    whole: true,
    description:
      'A post scheduler for one person who ships a product. Write a post once, see how each network shows it, and Builtiz posts it at the time you choose.',
  },
  '/privacy': {
    title: 'Privacy policy',
    description: 'What Builtiz keeps about you, why, who else sees it, how long it stays, and how to delete it.',
  },
  '/data-deletion': {
    title: 'Delete your Builtiz data',
    description: 'How to delete your Builtiz account and everything in it, how long it takes, and what stays.',
  },
  '/terms': {
    title: 'Terms of service',
    description: 'The agreement between you and Builtiz: your account, your posts, the networks, payment, and ending it.',
  },
  '/refunds': {
    title: 'Refund policy',
    description: 'A full refund within 14 days of your first payment for a Builtiz plan.',
  },
  // The plans (lib/site-pricing.ts). The title names the plans, from their list, and neither names a number, so a new
  // price cannot leave them wrong ("Pricing, Builtiz" alone used 16 of about 60 characters: the 13 Dec site audit). It
  // leads with Builtiz, as people search for it, and so is set whole: after the template it read as a list of four.
  '/pricing': {
    title: `${SITE_NAME} pricing: ${planNames()} plans`,
    description: 'Compare Free, Builder and Pro. See monthly and yearly prices, how many accounts you can connect and which plans include X.',
  },
  // The list of AI assistants (lib/site-assistants.ts): drawn, and in the sitemap, only while an assistant is shown.
  '/assistants': {
    title: 'AI assistants that work with Builtiz',
    description: 'Connect your AI assistant to Builtiz to draft and schedule social posts. You need a Builtiz account. No social account is needed to draft.',
  },
  // The network part of the site (lib/site-networks.ts): the list, then one page per network that is `live`;
  // site-networks.test.ts holds the two lists together.
  '/networks': {
    title: 'Networks Builtiz posts to',
    description: `Schedule posts on Bluesky, Mastodon, Discord, LinkedIn, Telegram and X. Check which accounts you can connect and how to get started.`,
  },
  '/networks/bluesky': {
    title: 'Bluesky post scheduler',
    description: `Schedule Bluesky posts with Builtiz. Connect with an app password in ${connectSteps('bluesky')}. See how links and images affect your post.`,
  },
  '/networks/mastodon': {
    title: 'Mastodon post scheduler',
    description: `Connect your Mastodon account in ${connectSteps('mastodon')}. Check your Mastodon server’s character limit and schedule posts with Builtiz.`,
  },
  '/networks/discord': {
    title: 'Discord message scheduler',
    description: `Schedule messages in a Discord channel without pinging members. See which permissions you need and connect in ${connectSteps('discord')}.`,
  },
  '/networks/linkedin': {
    title: 'LinkedIn post scheduler',
    description: `Schedule posts on your personal LinkedIn profile. Connect in ${connectSteps('linkedin')} and see where LinkedIn cuts off a long post.`,
  },
  '/networks/x': {
    title: 'X post scheduler',
    description: `Schedule posts on X with a paid Builtiz plan. Connect in ${connectSteps('x')} and see how links count toward the character limit.`,
  },
  // The free tools (lib/site-tools.ts): the job, then "free" (docs/site-guide.md, "Free tool").
  '/tools/social-media-bio-generator': {
    title: 'Social media bio generator, free Profile Kit',
    description: 'Turn one description into bios for 10 networks. Edit each version, crop a profile picture or banner and download free AI writing skills. No sign-up.',
  },
  '/tools/mastodon-character-limit': {
    title: 'Mastodon character limit by server, free',
    description: "Look up any Mastodon server's character limit, read from the server itself, and check that your post fits. Free, with no account.",
  },
  // In review (decision 1A): the title and description say so, so a search result never reads as open.
  '/networks/instagram': {
    title: 'Instagram in Builtiz, not open yet',
    description: `Instagram is not open yet. Preview the account requirements, setup and permissions for Instagram Business and Creator accounts.`,
  },
  '/networks/youtube': {
    title: 'YouTube in Builtiz, not open yet',
    description: `YouTube is not open yet. Preview the setup, video requirements and permissions for your YouTube channel.`,
  },
  '/networks/telegram': {
    title: 'Telegram post scheduler',
    description: `Schedule Telegram updates for your subscribers or group. See what you need and connect in ${connectSteps('telegram')}.`,
  },
} as const satisfies Record<string, PageSeo>;

export type SitePath = keyof typeof SITE_SEO;

/**
 * Whether a title is set whole, past the template: the home page's, and any whose own words name Builtiz ("Delete your
 * Builtiz data"), so no title says Builtiz twice (the 13 Dec site audit found seven that did).
 */
export function setWhole(seo: PageSeo): boolean {
  return seo.whole === true || new RegExp(`\\b${SITE_NAME}\\b`).test(seo.title);
}

/** The title as a search result and a link card show it. */
export function fullTitle(seo: PageSeo): string {
  return setWhole(seo) ? seo.title : TITLE_TEMPLATE.replace('%s', seo.title);
}

/**
 * The link preview every public page shows in a link card (scripts/brand/README.md). Its words name the live networks;
 * the picture names the ones listed in scripts/brand/link-preview.json, and a test fails when the two differ.
 */
export const LINK_PREVIEW = {
  url: '/brand/link-preview.png',
  width: 1200,
  height: 630,
  alt: `Builtiz: write once, shaped for each network. For ${networksSentence(liveNetworkNames())}.`,
} as const;

/**
 * The search fields of an assistant's own page, made from its name, so showing an assistant is one line in
 * lib/site-assistants.ts. A test holds every assistant's to the same limits as the pages above.
 */
export function assistantSeo(name: string): PageSeo {
  return {
    title: `Builtiz in ${name}: draft and schedule posts`,
    description: `Connect ${name} to Builtiz to draft social posts, adapt them for each network, schedule posts and see what’s coming up.`,
  };
}

/**
 * A page's metadata from its address and search fields: title, description, its one address on builtiz.com, and the
 * Open Graph and X card tags. The addresses are relative: the site's layout sets `metadataBase` to the site's own host,
 * never the inner `/site`.
 */
export function metadataOf(path: string, seo: PageSeo): Metadata {
  const title = fullTitle(seo);
  return {
    title: setWhole(seo) ? { absolute: seo.title } : seo.title,
    description: seo.description,
    alternates: { canonical: path },
    openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_US', url: path, title, description: seo.description, images: [LINK_PREVIEW] },
    twitter: { card: 'summary_large_image', title, description: seo.description, images: [LINK_PREVIEW] },
  };
}
