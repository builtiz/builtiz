import type { Assistant, SocialAccount } from '@builtiz/contracts';

export const ASSISTANT_STATS_NOTICE = 'When your assistant checks stats on Bluesky or Mastodon, Builtiz can save the public counts and time.';

export const X_ASSISTANT_ACCESS = 'Assistants see a private label for each X account. If you include X, review and confirm all destinations in Builtiz.';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function assistantAccountTarget(assistant: unknown, account: unknown) {
  if (assistant === undefined && account === undefined) return undefined;
  if (typeof assistant !== 'string' || typeof account !== 'string' || !uuid.test(assistant) || !uuid.test(account)) return null;
  return { assistantId: assistant.toLowerCase(), accountId: account.toLowerCase() };
}

type PostingAccess = Pick<Assistant, 'canPost' | 'socialAccountIds'>;

export function accountMayPost(assistant: PostingAccess, accountId: string) {
  return assistant.canPost && assistant.socialAccountIds.includes(accountId);
}

/** A drafts-only assistant must never regain posting on old destinations as a side effect of granting one account. */
export function changeAccountPosting(assistant: PostingAccess, accountId: string, allowed: boolean): PostingAccess {
  if (!allowed) return {
    canPost: assistant.canPost,
    socialAccountIds: assistant.socialAccountIds.filter(id => id !== accountId),
  };
  return {
    canPost: true,
    socialAccountIds: assistant.canPost ? [...new Set([...assistant.socialAccountIds, accountId])] : [accountId],
  };
}

export function canChooseAssistantPostingAccount(account: Pick<SocialAccount, 'network' | 'state'>): boolean {
  return account.network !== 'tiktok' && account.state !== 'disconnected';
}

export function settingsPostingChange(choice: PostingAccess, accounts: readonly Pick<SocialAccount, 'id' | 'network' | 'state'>[] | null) {
  if (!choice.canPost) return { canPost: false };
  const selected = choice.socialAccountIds.filter(id => accounts?.some(account => account.id === id && canChooseAssistantPostingAccount(account)));
  if (selected.length === 0) return null;
  return { canPost: true, socialAccountIds: selected };
}
