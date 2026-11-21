/**
 * The account this tab believes is signed in, for the calls that are not made by a draft's own saver (the list,
 * a delete from the list, Undo). Every drafts call names the account it is meant for, and the API refuses a
 * call meant for another account than the cookie's. The session fills this in (lib/session-store.ts).
 */
let reader: () => string | null = () => null;

export function readAccountWith(read: () => string | null): void {
  reader = read;
}

export function currentAccount(): string | null {
  return reader();
}
