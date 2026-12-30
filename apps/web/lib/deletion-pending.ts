import type { Me } from '@builtiz/contracts';

const SUPPORT = '/settings/support';

/** All signed-in places retain this notice while the account's confirmed deletion request is pending. */
export function deletionPendingNotice(me: Pick<Me, 'deletionPending'> | null | undefined, path: string | null): { words: string; href: string | null } | null {
  if (!me?.deletionPending) return null;
  return {
    words: 'Your account deletion is in progress. Scheduled posts will stay paused and new posts cannot be sent. Posts already being sent may still appear.',
    href: path === SUPPORT ? null : SUPPORT,
  };
}
