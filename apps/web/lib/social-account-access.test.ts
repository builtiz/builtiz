import type { SocialAccountPermissions } from '@builtiz/contracts';
import { returnPathOf } from './network-sign-in';
import { describe, expect, it } from 'vitest';
import { assistantAccountAccess, assistantAccountAccessHref, networkAccountAccess, socialAccountAccessHref, verifiedNetworkAccess } from './social-account-access';

describe('social account permissions', () => {
  it('opens only the requested destination and encodes the entire identifier', () => {
    expect(socialAccountAccessHref('account&reconnect=other')).toBe('/social-accounts?access=account%26reconnect%3Dother');
    expect(assistantAccountAccessHref('assistant', 'account')).toBe('/settings?assistant=assistant&account=account#ai-assistants');
  });

  it('keeps the exact account panel after a provider reconnection', () => {
    expect(returnPathOf({ pathname: '/social-accounts', search: '?access=chosen&network=linkedin&connected=chosen&again=1' })).toBe('/social-accounts?access=chosen');
  });

  it('checks the assistant switch and the exact destination before describing a posting grant', () => {
    const account = { id: 'account', state: 'connected' } as const;
    expect(assistantAccountAccess({ canPost: false, socialAccountIds: [account.id] }, account)).toBe('Posting off');
    expect(assistantAccountAccess({ canPost: true, socialAccountIds: ['other'] }, account)).toBe('Posting off');
    expect(assistantAccountAccess({ canPost: true, socialAccountIds: [account.id] }, account)).toBe('Posting permission granted');
    expect(assistantAccountAccess({ canPost: true, socialAccountIds: [account.id] }, { ...account, state: 'needs_reconnecting' })).toBe('Reconnect account to use posting permission');
  });

  it('shows only provider capabilities recorded at connection time', () => {
    const permissions: SocialAccountPermissions = {
      posting: 'checked_at_connect', destinationOnly: false, verified: ['publish', 'upload_media'],
    };
    expect(verifiedNetworkAccess({ state: 'connected', permissions })).toEqual(['Post', 'Upload media']);
    expect(verifiedNetworkAccess({ state: 'needs_reconnecting', permissions })).toEqual([]);
    expect(verifiedNetworkAccess({ state: 'connected' })).toEqual([]);
  });

  it('describes recorded connect-time evidence without promoting a request to a grant', () => {
    expect(networkAccountAccess({ state: 'connected' })).toContain('review the permissions');
    expect(networkAccountAccess({ state: 'connected', permissions: { posting: 'requested_at_connect', destinationOnly: true } })).toContain('requested permission');
    expect(networkAccountAccess({ state: 'connected', permissions: { posting: 'checked_at_connect', destinationOnly: false } })).toContain('checked posting access when you connected');
    expect(networkAccountAccess({ state: 'needs_reconnecting', permissions: { posting: 'checked_at_connect', destinationOnly: false } })).toContain('Reconnect');
  });
});
