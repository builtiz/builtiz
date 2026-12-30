import type { Post, SocialAccount } from '@builtiz/contracts';
import { couldStillAppear, unclear, type PostLineWords } from './social-accounts';
import { socialProfileHref } from './social-profile';

type DeliveryAccount = Pick<SocialAccount, 'id' | 'network' | 'state' | 'channelUrl' | 'networkAccountId'>;

/** Link to the exact connected Discord destination when the person needs to check it. */
export function deliveryRowLine(post: Post, line: PostLineWords, accounts: readonly DeliveryAccount[]): PostLineWords {
  if (post.network !== 'discord' || (!unclear(post) && !couldStillAppear(post))) return line;

  const account = accounts.find((one) => one.id === post.socialAccount?.id && one.network === 'discord');
  const href = account ? socialProfileHref(account) : null;
  // Keep the current recovery words, including distinct warnings when an earlier attempt may still appear.
  return href ? { ...line, link: { label: 'Open Discord channel', href } } : line;
}

/** Require the result shown on the row to match the latest local post before a retry. */
export function sameDelivery(shown: Post, current: Post | undefined): current is Post {
  return !!current && current.id === shown.id && current.draftId === shown.draftId &&
    current.network === shown.network && current.socialAccount?.id === shown.socialAccount?.id &&
    current.socialAccount?.state === shown.socialAccount?.state && current.state === shown.state &&
    current.problem === shown.problem && current.publishAt === shown.publishAt;
}
