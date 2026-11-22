import type { PostSummary } from '@builtiz/contracts';

/**
 * One place the lists of posts and the Calendar tell what they read. The social accounts in memory listen
 * (lib/social-accounts-store.ts): a post seen on hold for a reason they do not know yet makes them read once
 * more, so the banner appears without a request per screen.
 */
let listener: (posts: readonly PostSummary[]) => void = () => undefined;

export function whenPostsSeen(hear: (posts: readonly PostSummary[]) => void): void {
  listener = hear;
}

export function postsSeen(posts: readonly PostSummary[]): void {
  listener(posts);
}
