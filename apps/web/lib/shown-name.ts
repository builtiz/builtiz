/**
 * A social account as people see it named: its @name where the network has one (Bluesky), else the name the
 * person shows there (LinkedIn gives a self-serve app no @name). One function, so every screen names an
 * account the same way. Kept in a module of its own: the frame of every screen uses it.
 */
export function shownName(account: { handle: string; name?: string; network?: string }): string {
  if (account.handle) return `@${account.handle}`;
  return account.name?.trim() || 'your account';
}
