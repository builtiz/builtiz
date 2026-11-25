import type { PostSummary } from '@builtiz/contracts';

/**
 * One place the lists of posts and the Calendar tell what they read. The social accounts in memory listen
 * (lib/social-accounts-store.ts): a post seen on hold for a reason they do not know yet makes them read once
 * more, so the banner appears without a request per screen. The saved choices listen too (lib/saved-choices-store.ts):
 * a post seen going out may be newer than the "Last post" chip.
 */
const listeners = new Set<(posts: readonly PostSummary[]) => void>();

export function whenPostsSeen(hear: (posts: readonly PostSummary[]) => void): void {
  listeners.add(hear);
}

export function postsSeen(posts: readonly PostSummary[]): void {
  for (const hear of listeners) hear(posts);
}
