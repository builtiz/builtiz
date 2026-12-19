import type { PostEngagement, PostSummary } from '@builtiz/contracts';

export const metrics = {
  bluesky: ['Likes', 'Replies', 'Reposts', 'Quotes'],
  mastodon: ['Favorites', 'Replies', 'Boosts', 'Accepted quotes'],
} as const;
export type CountNetwork = keyof typeof metrics;

export function countValues(network: CountNetwork, result: PostEngagement) {
  if (result.status !== 'available') return null;
  if ('network' in result) return network === result.network
    ? [result.favourites, result.replies, result.boosts, result.acceptedQuotes] as const : null;
  return network === 'bluesky' ? [result.likes, result.replies, result.reposts, result.quotes] as const : null;
}

/** Start with the filtered delivery report. Its groups may contain versions delivered on different days. */
export function comparisonOptions(rows: readonly PostSummary[], network: CountNetwork) {
  const unique = new Map<string, PostSummary>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    const account = row.socialAccount;
    if (row.network !== network || account?.network !== network || !account.id || row.state !== 'posted'
      || !row.postedAt || unique.has(row.id)) continue;
    unique.set(row.id, row);
    counts.set(account.id, (counts.get(account.id) ?? 0) + 1);
  }
  return [...unique.values()].filter((row) => counts.get(row.socialAccount!.id)! >= 2)
    .sort((a, b) => Date.parse(b.postedAt!) - Date.parse(a.postedAt!));
}

export function replySummary(first: number | null, second: number | null) {
  if (first === null || second === null) return '';
  if (first === second) return first === 0 ? 'Neither post has replies yet.' : 'Both posts have the same number of replies.';
  const gap = Math.abs(first - second);
  return `The ${first > second ? 'first' : 'second'} post has ${gap.toLocaleString('en-US')} more ${gap === 1 ? 'reply' : 'replies'}.`;
}
