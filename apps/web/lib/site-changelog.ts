/**
 * The changelog (builtiz.com/changelog and its feed): what a person can do now, newest first, each entry whole
 * (Register 9 Dec, 9). Only what is on the hosted copy or in the published release, with the day it was merged there.
 * A network that is not open to everyone is never named here. Add an entry in the pull request that ships the change.
 */
import type { PublishedRelease } from './site-pages';
import { SITE_NAME, SITE_SEO } from './site-seo';

export interface ChangelogEntry {
  /** Its address on the page, `#id`. Kept once published: feeds and other sites link to it. */
  id: string;
  /** `YYYY-MM-DD`. */
  on: string;
  /** At most 6 words. */
  title: string;
  /** 1 to 3 sentences. */
  text: string;
  link?: { href: string; label: string };
}

const SHIPPED: readonly ChangelogEntry[] = [
  {
    id: 'launch-post-skill',
    on: '2026-12-29',
    title: 'Write launch posts with Claude',
    text: 'Add a free skill to Claude and tell it what you shipped. You get posts for Bluesky, X and LinkedIn, and a follow-up.',
    link: { href: '/tools/claude-launch-post-skill', label: 'Get the skill' },
  },
  {
    id: 'post-stats',
    on: '2026-12-18',
    title: 'Stats from Bluesky and Mastodon',
    text: 'Open Analytics to see which posts the network has, and how each one did on Bluesky and Mastodon.',
  },
  {
    id: 'try-a-schedule',
    on: '2026-12-18',
    title: 'Try a schedule without signing in',
    text: 'Write a post on the home page, pick a time and see it for each network. Nothing is posted.',
    link: { href: '/#write', label: 'Try a schedule' },
  },
  {
    id: 'profile-kit',
    on: '2026-12-17',
    title: 'A free Profile Kit',
    text: 'Write one description and edit it for 10 networks. Crop a profile picture and a banner too. It needs no account.',
    link: { href: '/tools/social-media-bio-generator', label: 'Open Profile Kit' },
  },
  {
    id: 'approvals',
    on: '2026-12-16',
    title: 'Approve what your assistant drafts',
    text: 'Approvals shows each draft your AI assistant wrote and what a network still needs. Approve it, or delete it and press Undo if you change your mind.',
    link: { href: '/assistants', label: 'Connect an assistant' },
  },
  {
    id: 'images',
    on: '2026-12-15',
    title: 'Images on your posts',
    text: 'Add images, describe each one and put them in order. Post them on Bluesky, Mastodon, LinkedIn, Telegram and Discord.',
  },
];

/** Set to the day of v0.1.0 when a later release is published, so its entry keeps its own day. */
export const FIRST_RELEASE_DAY: string | null = null as string | null;

/** The entries with `release` out: its own first, then the rest. */
export function changelogEntries(release: PublishedRelease): ChangelogEntry[] {
  const first: ChangelogEntry = {
    id: 'run-your-own-copy',
    on: FIRST_RELEASE_DAY ?? release.on,
    title: 'Run your own copy',
    text: 'Start all of Builtiz on your own computer with Docker and one command. Try it with a made-up account first. The first release is v0.1.0.',
    link: { href: '/docs/self-host', label: 'Read the steps' },
  };
  return [...SHIPPED, first].sort((a, b) => b.on.localeCompare(a.on));
}

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** The feed at /changelog/rss.xml. */
export function changelogFeed(origin: string, entries: readonly ChangelogEntry[]): string {
  const items = entries.flatMap(({ id, on, title, text }) => {
    const href = `${origin}/changelog#${id}`;
    return ['    <item>', `      <title>${xml(title)}</title>`, `      <link>${href}</link>`, `      <guid isPermaLink="true">${href}</guid>`, `      <pubDate>${new Date(`${on}T12:00:00Z`).toUTCString()}</pubDate>`, `      <description>${xml(text)}</description>`, '    </item>'];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${SITE_NAME} changelog</title>`,
    `    <link>${origin}/changelog</link>`,
    `    <description>${xml(SITE_SEO['/changelog'].description)}</description>`,
    '    <language>en</language>',
    `    <atom:link href="${origin}/changelog/rss.xml" rel="self" type="application/rss+xml" />`,
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
