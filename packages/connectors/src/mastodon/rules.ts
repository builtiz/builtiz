import type { NetworkRules } from '../rules-shape.js';

/**
 * Mastodon's rules, read from its documentation and its source code on 25 and 27 Nov 2026
 * (`app/validators/status_length_validator.rb`, `docs.joinmastodon.org/user/posting/`).
 *
 * Each server sets its own limit (500 on most), read at connect from `GET /api/v2/instance` into the account's own
 * limit (`social_accounts.text_max`). A person connects by typing their address (`@name@server`), which says whose
 * sign-in page it is. A lost reply is settled by reading the account's newest posts and matching the words: Mastodon
 * keeps our key (`Idempotency-Key`) for an hour, but gives no way to look a post up by it.
 */

/** Every link counts this many, however long it is (`characters_reserved_per_url`, 23 on every server read). */
export const MASTODON_URL_CHARS = 23;

/**
 * A link as Mastodon counts it: only with `http://` or `https://` (`extract_url_without_protocol: false`). Mastodon
 * leaves a closing mark at the end out of the link (`https://a.example/x.` ends before the full stop), so it is cut
 * off here and counted as itself: where Mastodon keeps it in the link, this counts one more, never one fewer.
 */
const LINK = /https?:\/\/[^\s<>"]+/giu;
const LINK_TAIL = /(?<![.,:;!?'")\]}>…])[.,:;!?'")\]}>…]+$/u;

/**
 * A mention of someone on another server, `@name@server`: Mastodon counts only `@name`. The pattern is Mastodon's
 * own (`Account::MENTION_RE`): not after a letter, a digit, `_` or `/`. Written so a long one is read in one pass:
 * runs of letters joined by dots or dashes, never two runs that can take the same characters.
 */
const MENTION = /(?<![\p{L}\p{N}_/])@([a-z0-9_]+(?:[.-]+[a-z0-9_]+)*)@[.-]*[\p{L}\p{N}_]+(?:[.-]+[\p{L}\p{N}_]+)*/giu;

let segmenter: Intl.Segmenter | undefined;
const graphemes = (text: string): number => {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let total = 0;
  for (const _ of segmenter.segment(text)) total += 1;
  return total;
};

/**
 * Characters as Mastodon counts them: as a person sees them (one family emoji is one), every link 23, and a mention of
 * someone on another server only its `@name`. Runs in a browser too.
 */
export function countMastodon(text: string): number {
  const placeholder = 'x'.repeat(MASTODON_URL_CHARS);
  const linked = text.replace(LINK, (match) => {
    const tail = LINK_TAIL.exec(match)?.[0] ?? '';
    return placeholder + tail;
  });
  return graphemes(linked.replace(MENTION, (_match, name: string) => `@${name}`));
}

export const MASTODON_RULES: NetworkRules = {
  name: 'Mastodon',
  text: { max: 500, count: countMastodon },
  // Read 13 Dec 2026 from Mastodon's server code, 3.5 to 5.0.1 (docs/research/2026-12-14-media-and-networks/
  // slice-2-images-gaps.md): every server from 3.5 takes 4 images, each under 10 MB (16 MB from 4.2), with a
  // description of 1,500 characters (10,000 from 5.0); the lowest of each is used, since servers differ. A GIF is
  // taken beside photos; the server makes a moving one a looping video, at the upload or after it (202, waited
  // for). An upload is used again for 50 minutes only, inside the hour the server keeps the post's `Idempotency-Key`:
  // a retry that reuses one then gets the first post back, on every version. Before 4.3 a server posts without an
  // upload it no longer holds (no error), so a reuse after the hour could post twice, without its images.
  images: { max: 4, maxBytes: 10_000_000, descriptionMax: 1500, gif: 'any', keptSeconds: 50 * 60 },
  linkPreview: 'network',
  check: 'words',
  readAgainBeforeNewPost: true,
  signIn: 'network-page-by-address',
  // Mastodon's sign-ins do not end with time and have no renewal: "renewing" checks that the sign-in still works.
  renewal: 'builtiz',
  // Mastodon's page lists every scope Builtiz asks for (`MASTODON_SCOPES`), reading posts and uploading media among
  // them; Builtiz reads the account's newest posts only when a post's reply was lost (`findPost`), and uploads a
  // post's images.
  beforeLeaving: 'Mastodon\'s page lists reading your posts and uploading media. Builtiz reads only your newest posts, to check that a post it sent arrived. It uploads only the images you add to a post.',
  // Mastodon's purple, from its brand page.
  color: '#6364FF',
  readOn: '2026-11-27',
};
