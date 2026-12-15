import type { NetworkRules } from '../rules-shape.js';
import { xWeightedLength } from './count.ts';

/**
 * X's rules, read from docs.x.com on 25 Nov 2026. The count is X's weighted one, hand-written from X's published
 * ranges with tests (`count.ts`; decided 25 Nov: no twitter-text package).
 *
 * Decided 25 Nov 2026: one X account per post (X bars the same words on several accounts); hosted X posts are
 * counted against an allowance and a daily cap before Schedule; a lost reply is settled by reading the account's
 * newest posts and matching the words (X takes no key of ours).
 */
/**
 * An X account's first days on Builtiz: at most this many posts a day, with or without a plan (decided 25 Nov 2026,
 * kept for plans on 11 Dec 2026). It keeps a new account from sending a month of posts through Builtiz's X app in a
 * day. The check before Schedule and the pricing page both read it.
 */
export const X_FIRST_WEEK = { days: 7, postsPerDay: 10 } as const;

export const X_RULES: NetworkRules = {
  name: 'X',
  // X's own weighted count (count.ts): most scripts 1, Chinese, Japanese, Korean and emoji 2, any link 23.
  text: {
    max: 280,
    count: xWeightedLength,
    // Said where X's count runs ahead of the typing: a link of any length counts 23.
    countNote: { words: 'On X, a link counts as 23 characters.', when: (text) => (xWeightedLength.links?.(text).length ?? 0) > 0 },
  },
  linkPreview: 'network',
  // Read 14 Dec 2026 from X's media pages and its API description (docs/research/2026-12-14-media-and-networks/
  // slice-2-images-gaps.md): JPG, PNG, GIF and WEBP up to 5 MB in one upload, alt text up to 1,000 characters, one
  // animated GIF alone. X's pages now say a post may hold 20 photos, with no date and nothing on accounts without
  // Premium; Builtiz sends 4, as X long took, until a live post shows more work. An upload is never used again.
  images: { max: 4, maxBytes: 5_000_000, descriptionMax: 1000, gif: 'alone' },
  // X processes a GIF after it arrives: waited for, a minute at most (`waitUntilReady`).
  publishWaitSeconds: 60,
  // A post with images may be listed late, as a busy Mastodon server's is: read once more before it is replaced.
  readAgainBeforeNewPost: 'with_images',
  check: 'words',
  signIn: 'network-page',
  renewal: 'builtiz',
  onePerPost: true,
  checksBeforeSchedule: true,
  // A post past what Builtiz reads back: the person looks at their own posts.
  ownPosts: 'https://x.com/{handle}',
  // X's limits run in 15-minute windows.
  signInWaitMinutes: 15,
  // X keeps one live sign-in per person for an app (to confirm live).
  oneSignInPerPerson: true,
  refusesBeforeWriting: true,
  // X's page lists more than Builtiz uses: said before the person sees it.
  beforeLeaving: "X's page lists reading your posts and uploading media. Builtiz reads only your newest posts, to check that a post it sent arrived. It uploads only the images you add to a post.",
  // X's mark is black; drawn in ink so it shows in a dark look too.
  color: null,
  readOn: '2026-11-25',
};
