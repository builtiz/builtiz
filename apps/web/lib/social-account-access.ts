import type { Assistant, SocialAccount } from '@builtiz/contracts';
import { SOCIAL_ACCOUNTS } from './social-accounts';

export function socialAccountAccessHref(id: string): string {
  return `${SOCIAL_ACCOUNTS}?access=${encodeURIComponent(id)}`;
}

export function assistantAccountAccessHref(assistantId: string, accountId: string): string {
  const query = new URLSearchParams({ assistant: assistantId, account: accountId });
  return `/settings?${query}#ai-assistants`;
}

export function assistantAccountAccess(assistant: Pick<Assistant, 'canPost' | 'socialAccountIds'>, account: Pick<SocialAccount, 'id' | 'state'>): string {
  if (!assistant.canPost || !assistant.socialAccountIds.includes(account.id)) return 'Posting off';
  return account.state === 'connected' ? 'Posting permission granted' : 'Reconnect account to use posting permission';
}

export function networkAccountAccess(account: Pick<SocialAccount, 'state' | 'permissions'>): string {
  if (account.state !== 'connected' || account.permissions?.posting === 'unavailable') {
    return 'Reconnect this account to restore access to post.';
  }
  if (account.permissions?.posting === 'checked_at_connect') {
    return 'Builtiz checked posting access when you connected this account.';
  }
  if (account.permissions?.posting === 'requested_at_connect') {
    return 'Builtiz requested permission to post when you connected. Check the network for the permissions you approved.';
  }
  return 'Builtiz uses this connection to post. Check the network to review the permissions for this account.';
}

const capabilityNames = {
  publish: 'Post',
  read_profile: 'Read profile',
  read_posts: 'Read posts',
  upload_media: 'Upload media',
} as const;

export function verifiedNetworkAccess(account: Pick<SocialAccount, 'state' | 'permissions'>): string[] {
  if (account.state !== 'connected' || account.permissions?.posting === 'unavailable') return [];
  return (account.permissions?.verified ?? []).map((capability) => capabilityNames[capability]);
}
