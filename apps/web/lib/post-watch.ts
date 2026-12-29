import type { PostSummary } from '@builtiz/contracts';

/** How often a list that may change by itself is read again, never faster. */
export const POLL_MS = 15_000;
/** A post due within this long may start posting at any moment. */
export const DUE_SOON_MS = 5 * 60_000;

/** True while a post shown may change by itself soon (due within 5 minutes, Posting now or Checking), so it is worth reading again. */
export function needsWatching(posts: readonly (Pick<PostSummary, 'state' | 'publishAt'> & Partial<Pick<PostSummary, 'problem'>>)[], now: number): boolean {
  // A post only the person can settle (LinkedIn could not be asked) changes by itself never: it is not read again.
  return posts.some((post) => post.state === 'posting' || (post.state === 'checking' && post.problem !== 'unclear') || (post.state === 'scheduled' && Date.parse(post.publishAt) <= now + DUE_SOON_MS));
}

/** When a visible draft next needs a delivery read, even when a scheduled time is long past. */
export function visibleWatchDelay(post: Pick<PostSummary, 'state' | 'publishAt'> & Partial<Pick<PostSummary, 'problem'>>, now: number): number | null {
  if (post.state === 'posting' || (post.state === 'checking' && post.problem !== 'unclear')) return 0;
  if (post.state !== 'scheduled') return null;
  const at = Date.parse(post.publishAt);
  return Number.isFinite(at) ? Math.max(0, at - DUE_SOON_MS - now) : null;
}

/** After Post now, how often the one post is read until it is posted or failed, and for how long at most. */
export const SETTLE_EVERY_MS = 4_000;
export const SETTLE_TRIES = 8;

/**
 * When to read one post again after Post now: just after its time, then every few seconds while it is posting or
 * being checked. Null once it is settled (posted, failed, on hold), gone, or the tries are used up; the lists' own slower
 * reading takes over then.
 */
export function nextSettleCheck(post: (Pick<PostSummary, 'state' | 'publishAt'> & Partial<Pick<PostSummary, 'problem'>>) | null, now: number, tries: number): number | null {
  if (!post || post.state === 'posted' || post.state === 'failed' || post.state === 'on_hold' || tries >= SETTLE_TRIES) return null;
  if (post.state === 'checking' && post.problem === 'unclear') return null;
  if (post.state === 'scheduled') return Math.max(Date.parse(post.publishAt) + 1_500 - now, 1_000);
  return SETTLE_EVERY_MS;
}
