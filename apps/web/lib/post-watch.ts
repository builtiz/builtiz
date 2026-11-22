import type { PostSummary } from '@builtiz/contracts';

/** How often a list that may change by itself is read again, never faster. */
export const POLL_MS = 15_000;
/** A post due within this long may start posting at any moment. */
export const DUE_SOON_MS = 5 * 60_000;

/** True while a post shown may change by itself soon (due within 5 minutes, Posting now or Checking), so it is worth reading again. */
export function needsWatching(posts: readonly Pick<PostSummary, 'state' | 'publishAt'>[], now: number): boolean {
  return posts.some((post) => post.state === 'posting' || post.state === 'checking' || (post.state === 'scheduled' && Date.parse(post.publishAt) <= now + DUE_SOON_MS));
}
