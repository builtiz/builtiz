/**
 * Whose data a request works on. There is no sign-in yet, so every request is
 * the one local account, the same value `posts.account_id` defaults to. Sign-in
 * replaces the body of `currentAccount`; every draft query already takes the
 * account as a parameter, so nothing else changes.
 */
export const LOCAL_ACCOUNT = 'local';

export function currentAccount(): string {
  return LOCAL_ACCOUNT;
}
