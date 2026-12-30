import type { NetworkRules } from '../rules-shape.js';

/**
 * Threads' rules, read 25 Nov 2026 from Meta's Threads API pages (overview, posts, publishing reference,
 * troubleshooting, long-lived tokens).
 *
 * - **Length:** "Text posts are limited to 500 characters", and "emojis are counted as the number of UTF-8 bytes".
 *   How other characters count is not documented, so each is counted as at least one per code point: the count is
 *   never lower than Threads' own, and a post the composer accepts is not refused for its length. To be confirmed
 *   in the live test.
 * - **Links:** Threads builds the card for the first link itself, and refuses more than 5 different links.
 * - **Publishing:** a container first, then the publish; Meta asks for "about 30 seconds" between them. A lost reply
 *   is settled exactly by the container's own status, so the container's id is the post's key.
 * - **Images:** see `images` below (read 14 Dec 2026).
 * - **Sign-in:** Threads' own page; a token lasts 60 days and Builtiz renews it quietly (it must be at least a day
 *   old). A private profile's permission ends 90 days after the person allowed it, and only they can renew it.
 */
export const THREADS_TEXT_MAX = 500;
/** "The number of links is restricted to 5 or fewer." More fail at the container step. */
export const THREADS_LINK_MAX = 5;

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const encoder = new TextEncoder();
/** A grapheme that shows as an emoji: a pictograph, a flag's letters, a keycap, or one asked to show as emoji. */
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3\ufe0f]/u;
/** What people see as an emoji (™ and © count more too, but are not called emoji): for the note on the count. */
const SHOWN_AS_EMOJI = /[\p{Emoji_Presentation}\p{Regional_Indicator}\u20e3\ufe0f]/u;
/** A code point that belongs to an emoji: one above, a skin tone, or the joiner between people. */
const EMOJI_PART = /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\u20e3\ufe0f]/u;

/**
 * Threads' count: an emoji counts as its UTF-8 bytes (a simple one is 4; a family of four joined people 25), every
 * other character one per code point. Runs in the browser too: no Buffer, no package.
 */
export function threadsCount(text: string, by: Intl.Segmenter | null = segmenter ?? null): number {
  if (!by) {
    // No grapheme splitter (an old browser): every code point that is part of an emoji (a pictograph, a skin tone, a
    // flag letter, a joiner, a keycap or emoji selector) counts its bytes, so a joined emoji is never counted lower.
    let total = 0;
    for (const point of text) total += EMOJI_PART.test(point) ? encoder.encode(point).length : 1;
    return total;
  }
  let total = 0;
  for (const { segment } of by.segment(text)) total += EMOJI.test(segment) ? encoder.encode(segment).length : Array.from(segment).length;
  return total;
}

/** The marks that end a sentence, not a link. */
const LINK_TAIL = /(?<![).,!?;:'"\]])[).,!?;:'"\]]+$/;

/** The different links in a text, as Threads counts them: "All unique URLs found in the text field". */
export function threadsLinks(text: string): number {
  return new Set(text.match(/\bhttps?:\/\/[^\s<>"]+/gi)?.map((link) => link.replace(LINK_TAIL, '')) ?? []).size;
}

export const THREADS_RULES: NetworkRules = {
  name: 'Threads',
  text: { max: THREADS_TEXT_MAX, count: threadsCount, countNote: { words: 'On Threads, an emoji counts as more than 1 character.', when: (text) => SHOWN_AS_EMOJI.test(text) } },
  linkPreview: 'network',
  links: { max: THREADS_LINK_MAX, count: threadsLinks },
  check: 'exact',
  signIn: 'network-page',
  renewal: 'builtiz',
  // Said beside Connect: Builtiz reads posts to settle a lost reply, and a private profile's 90 days, which Threads'
  // page does not mention.
  beforeLeaving: 'Builtiz reads only your newest Threads posts, to check that a post it sent arrived. If your profile is private, Threads asks you to sign in again every 90 days.',
  // A private profile's permission, which no renewal moves: the reminder before its end says 90 days.
  signInDays: 90,
  // Read 14 Dec 2026 (posts, publishing reference, overview): "JPEG and PNG image types", at most 8 MB, aspect ratio
  // at most 10:1, `alt_text` up to 1,000 characters, a carousel of 2 to 20. A GIF is no image here (only GIPHY's, on a
  // text post). Threads fetches each image from an address (`byAddress`): Builtiz's own, answering only while the
  // post is sent. A container lasts 24 hours, but only the post's own container is used again, never its items
  // (reusing them under a new one is not documented), so nothing is kept (`keptSeconds`).
  images: { max: 20, maxBytes: 8_000_000, descriptionMax: 1000, maxRatio: 10, gif: 'no', byAddress: true },
  // Meta asks for about 30 seconds between the container and the publish; a text container is usually ready at once.
  // A carousel's items are waited for while it is prepared, on the images' own clock, so this wait stays as it is.
  publishWaitSeconds: 60,
  // No `removeAccessAt` yet: Meta's help names Settings, then "Website permissions"; its address is read in the live test.
  // Threads' mark is black; drawn in ink so it shows in a dark look too.
  color: null,
  readOn: '2026-11-25',
};
