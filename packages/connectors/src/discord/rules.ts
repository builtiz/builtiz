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

export const DISCORD_RULES: NetworkRules = {
  name: 'Discord',
  text: { max: DISCORD_MAX_CHARACTERS, count: countDiscord },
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
