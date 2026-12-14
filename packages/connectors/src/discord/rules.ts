import type { NetworkRules } from '../rules-shape.js';

/**
 * Discord's rules, read from Discord's developer documentation on 8 Dec 2026 (discord/discord-api-docs at 73332395,
 * `resources/webhook.mdx`, `resources/message.mdx`, `link-previews/overview.mdx`).
 *
 * Builtiz posts to one channel of a server through a webhook. A message holds at most 2,000 characters
 * ("the message contents (up to 2000 characters)"). Discord counts characters (the live check, 8 Dec 2026, in
 * docs/connectors.md); Builtiz counts UTF-16 units, as a browser's text box does: never fewer than Discord's count (an emoji counts 2).
 * Discord makes the preview of the first links itself, from the page's own tags. A webhook token cannot list a
 * channel's messages and takes no key of ours, so a lost reply cannot be settled: the person is asked.
 */
export const DISCORD_MAX_CHARACTERS = 2_000;

/** UTF-16 units, as a browser counts `maxlength`: an emoji outside the basic plane counts 2. */
export function countDiscord(text: string): number {
  return text.length;
}

/**
 * Images, read 14 Dec 2026 (docs/research/2026-12-14-media-and-networks/2c-telegram-discord-threads.md): the files go
 * inside the send, as `files[n]` parts named in `attachments` with each one's `description` ("max 1024 characters").
 * At most 10 a message (error 30015), "20 MiB" each by default; no total per call is stated. Builtiz fits each image
 * to 5,000,000 bytes, as on Telegram: ten go in one call inside its clock, and a worker holds less while it sends. Discord plays a GIF as it is, beside other images.
 * Nothing is uploaded ahead, so nothing is kept for a retry.
 */
export const DISCORD_IMAGES_MAX = 10;
export const DISCORD_DESCRIPTION_MAX = 1024;

export const DISCORD_RULES: NetworkRules = {
  name: 'Discord',
  text: { max: DISCORD_MAX_CHARACTERS, count: countDiscord },
  images: { max: DISCORD_IMAGES_MAX, maxBytes: 5_000_000, descriptionMax: DISCORD_DESCRIPTION_MAX, gif: 'any' },
  linkPreview: 'network',
  marks: 'kept',
  check: 'none',
  signIn: 'network-page',
  // A webhook does not end with time: "renewing" checks that it still exists.
  renewal: 'builtiz',
  // Discord's answer names neither the server nor the channel: the person names the channel once, after connecting.
  namedByPerson: true,
  // Discord makes a new webhook at every authorization; the one a reconnect replaces is deleted.
  newSignInEachConnect: true,
  place: 'channel',
  // Discord's Blurple, from its brand page (discord.com/branding, read 8 Dec 2026).
  color: '#5865F2',
  readOn: '2026-12-08',
};
