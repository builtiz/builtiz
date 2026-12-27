import type { Network } from '@builtiz/connectors/rules';
import type { PlanLimits, PlanName } from './site-prices';

export interface PlanFitDestination {
  network: Network;
  name: string;
  accounts: number;
}

export interface PostingEstimate {
  destinations: PlanFitDestination[];
  otherPosts: number;
  xPosts: number;
  xLinkOrImagePosts: number;
}

export function estimatePosts(
  destinations: PlanFitDestination[],
  updates: number,
  xLinkOrImagePosts: number,
): PostingEstimate {
  const xAccounts = destinations.find(({ network }) => network === 'x')?.accounts ?? 0;
  const otherAccounts = destinations
    .filter(({ network }) => network !== 'x')
    .reduce((sum, { accounts }) => sum + accounts, 0);
  return {
    destinations,
    otherPosts: updates * otherAccounts,
    xPosts: updates * xAccounts,
    xLinkOrImagePosts: xAccounts > 0 ? xLinkOrImagePosts : 0,
  };
}

/** A post containing both an image and a link uses one slot in the X subset. */
export function planFitLimits(plan: PlanName, limits: Readonly<PlanLimits>, estimate: PostingEstimate): string[] {
  const unmet = estimate.destinations
    .filter(({ accounts }) => accounts > limits.socialAccountsPerNetwork)
    .map(({ name, accounts }) => `${name} accounts (${accounts} of ${limits.socialAccountsPerNetwork})`);
  if (limits.postsPerMonth !== null && estimate.otherPosts > limits.postsPerMonth) {
    unmet.push(`posts outside X (${estimate.otherPosts} of ${limits.postsPerMonth} a month)`);
  }
  if (estimate.xPosts > limits.xPostsPerMonth) {
    unmet.push(plan === 'free' ? 'X posting requires a paid plan' : `X posts (${estimate.xPosts} of ${limits.xPostsPerMonth} a month)`);
  }
  if (limits.xPostsPerMonth > 0 && estimate.xLinkOrImagePosts > limits.xLinkPostsPerMonth) {
    unmet.push(`X posts with links or images (${estimate.xLinkOrImagePosts} of ${limits.xLinkPostsPerMonth} a month)`);
  }
  return unmet;
}
