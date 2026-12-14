import type { NetworkRules } from '../rules-shape.js';

/**
 * Telegram's rules, read 8 Dec 2026 from the Bot API reference (version 10.5, https://core.telegram.org/bots/api)
 * and the bots FAQ.
 *
 * - **Length:** sendMessage takes "1-4096 characters after entities parsing". Builtiz sends plain text (no
 *   `parse_mode`), so nothing is parsed away. Telegram counts entity offsets "in UTF-16 code units"; that the 4,096 is
 *   counted the same way is not written, so Builtiz counts UTF-16 units (an emoji is 2): never fewer than any other
 *   way of counting, so a post the composer accepts is not refused for its length. To be confirmed in the live check.
 * - **Links:** Telegram makes the preview of the first link itself.
 * - **A lost reply:** sendMessage takes no key, and no method reads a channel's posts or a post by its id, so a send
 *   whose answer was lost cannot be checked. The person looks at the channel; Builtiz never sends it again on its own.
 * - **Sign-in:** a bot token that never ends; the person's own bot, an admin of the channel with "Post messages".
 */
export const TELEGRAM_TEXT_MAX = 4096;

/** Telegram's count: UTF-16 code units, as it counts the positions in a message. */
export function telegramCount(text: string): number {
  return text.length;
}

export const TELEGRAM_RULES: NetworkRules = {
  name: 'Telegram',
  text: { max: TELEGRAM_TEXT_MAX, count: telegramCount },
  linkPreview: 'network',
  marks: 'entities',
  check: 'none',
  signIn: 'app-password',
  renewal: 'builtiz',
  // Telegram's mark is its blue, from telegram.org's own pages.
  color: '#2AABEE',
  readOn: '2026-12-08',
};
