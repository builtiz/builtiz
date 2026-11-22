import { SOCIAL_ACCOUNT_PREFIX } from './browser-keys';

/**
 * The social account a Builtiz account last chose for a new post, kept in this browser under that account's
 * own key. It holds only a social account's id. It is read only for its own account, it stays after a sign-out,
 * and an id that is no longer connected is ignored by the reader (lib/social-accounts.ts `chosenAccount`).
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const ID = /^[0-9a-f-]{36}$/i;
const keyOf = (account: string) => `${SOCIAL_ACCOUNT_PREFIX}${account}`;

export function readChoice(storage: Store | null, account: string | null): string | null {
  if (!storage || !account) return null;
  try {
    const kept = storage.getItem(keyOf(account));
    return kept && ID.test(kept) ? kept : null;
  } catch {
    return null;
  }
}

export function writeChoice(storage: Store | null, account: string | null, socialAccountId: string): void {
  if (!storage || !account || !ID.test(socialAccountId)) return;
  try {
    storage.setItem(keyOf(account), socialAccountId);
  } catch {
    // A full or blocked store: the choice lasts for this screen only.
  }
}
