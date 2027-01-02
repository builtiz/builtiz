import type { Post, SocialAccount } from '@builtiz/contracts';
import { couldStillAppear, unclear, type PostLineWords } from './social-accounts';
import { canCheckProfile, socialProfileHref } from './social-profile';

type DeliveryAccount = Pick<SocialAccount, 'id' | 'network' | 'state' | 'handle' | 'channelUrl' | 'networkAccountId'>;

/** A profile is somewhere to look, never evidence of delivery. Use the exact current account object for a fresh check. */
export function deliveryRowLine<T extends DeliveryAccount>(post: Post, line: PostLineWords, accounts: readonly T[]): PostLineWords & { checkProfile?: T } {
  const paused = post.state === 'on_hold' && post.problem === 'posting_paused';
  if (line.link || (!unclear(post) && !couldStillAppear(post) && !paused)) return line;
  const target = post.socialAccount;
  if (!target || target.network !== post.network || target.state !== 'connected') return line;
  const account = accounts.find((one) => one.id === target.id && one.network === post.network && one.state === 'connected');
  if (!account) return line;
  const href = socialProfileHref(account);
  if (href) {
    const label = account.network === 'discord' ? 'Open Discord channel' : account.network === 'youtube' ? 'Open YouTube channel' : 'Open Bluesky profile';
    const words = account.network === 'youtube' && line.words
      ? `${line.words} For private or unlisted videos, check YouTube Studio too.`
      : line.words;
    return { ...line, words, link: { label, href } };
  }
  return account.handle === target.handle && canCheckProfile(account) ? { ...line, checkProfile: account } : line;
}

/** Require the result shown on the row to match the latest local post before a retry. */
export function sameDelivery(shown: Post, current: Post | undefined): current is Post {
  return !!current && current.id === shown.id && current.draftId === shown.draftId &&
    current.network === shown.network && current.socialAccount?.id === shown.socialAccount?.id &&
    current.socialAccount?.state === shown.socialAccount?.state && current.state === shown.state &&
    current.problem === shown.problem && current.publishAt === shown.publishAt;
}
