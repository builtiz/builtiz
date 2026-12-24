import type { Post, SocialAccount } from '@builtiz/contracts';
import { couldStillAppear } from './post-rows';
import type { PostLineWords } from './social-accounts';
import { socialProfileHref } from './social-profile';

type DeliveryAccount = Pick<SocialAccount, 'id' | 'network' | 'state' | 'channelUrl' | 'networkAccountId'>;

/** Keep the current destination's recovery link beside its outcome, including older posts without channel IDs. */
export function deliveryRowLine(post: Post, line: PostLineWords, accounts: readonly DeliveryAccount[]): PostLineWords {
  if (post.network !== 'discord' || (post.state !== 'checking' && !couldStillAppear(post))) return line;

  const account = accounts.find((one) => one.id === post.socialAccount?.id && one.network === 'discord');
  const href = account ? socialProfileHref(account) : null;
  const channel = post.socialAccount?.name?.trim() || 'the channel';
  return {
    ...line,
    words: post.state === 'checking'
      ? `Discord didn't confirm delivery. Check ${channel} in Discord before sending again.`
      : line.words,
    link: href ? { label: 'Open Discord channel', href } : null,
  };
}

/** Reject an action if the post changed while the page was showing its previous result. */
export function sameDelivery(shown: Post, current: Post | undefined): current is Post {
  return !!current && current.id === shown.id && current.draftId === shown.draftId &&
    current.network === shown.network && current.socialAccount?.id === shown.socialAccount?.id &&
    current.socialAccount?.state === shown.socialAccount?.state &&
    current.state === shown.state && current.problem === shown.problem && current.publishAt === shown.publishAt;
}
