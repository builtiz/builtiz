/**
 * Who is signed in, in this browser, and the rules that protect a person's
 * work around signing in and out. Plain code with tests (session.test.ts);
 * the screens only show what it says.
 *
 * The rules:
 * - Text kept in the browser belongs to an account. It is kept under that
 *   account's id, and only that account is ever offered it.
 * - Signing out first saves. If something is still not saved, sign-out stops
 *   and says so; the person chooses to stay, or to sign out and delete it.
 * - Signing out empties what this browser remembers of the account: its kept
 *   text, the list of drafts, and the drafts opened before.
 * - A sign-in that ended while working is not a sign-out: nothing is emptied.
 *   The draft stays on screen, and after signing in again the save is sent.
 * - Unsaved text is any text of the account kept in this browser: the open
 *   draft's, another draft's, another tab's. Sign-out asks before deleting any.
 * - Other tabs hear a sign-out at once and forget too.
 * - A draft's saver belongs to the account that opened it (owned-work.ts).
 */

import type { Me } from '@builtiz/contracts';

export type SessionStatus =
  /** Not known yet: the first check has not answered. */
  | 'checking'
  | 'signed_in'
  | 'signed_out'
  /** Was signed in, and the sign-in ended while the person was working. */
  | 'ended'
  /** The check could not be made: Builtiz did not answer. */
  | 'unreachable';

export interface SessionState {
  status: SessionStatus;
  me: Me | null;
}

export type SignOutResult = 'signed_out' | 'unsaved' | 'failed';

export interface SessionDeps {
  /** Asks the API who is signed in. `null` when nobody is. Throws when the API did not answer. */
  fetchMe(): Promise<Me | null>;
  /** Tells the API to end this browser's sign-in. Throws when it did not answer. */
  endSession(): Promise<void>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | null;
  /** Tells this browser's other tabs, and hears them. */
  channel: { post(message: SessionMessage): void; listen(hear: (message: SessionMessage) => void): void } | null;
  /** Empties the list of drafts and the drafts opened before. */
  forgetDrafts(): void;
}

export type SessionMessage = { kind: 'signed_out' } | { kind: 'signed_in' };

/** Where this browser remembers whose kept text it holds, so it is known before the API has answered. */
export const ACCOUNT_KEY = 'builtiz:account';
/** Every kept text of an account starts with this, then the account's id. */
export const KEPT_PREFIX = 'builtiz:draft:';

export interface Session {
  state(): SessionState;
  subscribe(listener: () => void): () => void;
  /** Asks the API who is signed in. Safe to call again. */
  check(): Promise<void>;
  /** The account whose kept text this browser holds, or null when nobody is signed in here. */
  account(): string | null;
  /** An API call was refused for not being signed in. */
  refused(): void;
  /** The person signed in (again). Sends whatever waited. */
  signedIn(): Promise<void>;
  /**
   * Signs out. Saves first; if text is still not saved it answers `unsaved`
   * and changes nothing, unless `deleteUnsaved` says to go on.
   */
  signOut(options?: { deleteUnsaved?: boolean }): Promise<SignOutResult>;
  /** The open draft's saver says how to save now, and whether text is still unsaved. */
  watchUnsaved(work: UnsavedWork | null): void;
  /** Runs when a person signs in again after their sign-in ended, so a held save can be sent. */
  onSignedInAgain(run: () => void): () => void;
}

export interface UnsavedWork {
  /** Sends what is not saved yet. */
  flush(): Promise<void>;
  /** True while something typed has not reached the API. */
  hasUnsaved(): boolean;
}

export function createSession(deps: SessionDeps): Session {
  let state: SessionState = { status: 'checking', me: null };
  const listeners = new Set<() => void>();
  const againListeners = new Set<() => void>();
  let work: UnsavedWork | null = null;
  /** Goes up at each sign-out. An answer to a check that was asked before it is no longer true, and is dropped. */
  let signOuts = 0;

  const set = (next: SessionState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const readAccount = (): string | null => {
    try {
      return deps.storage?.getItem(ACCOUNT_KEY) ?? null;
    } catch {
      return null;
    }
  };
  const writeAccount = (accountId: string | null) => {
    try {
      if (accountId === null) deps.storage?.removeItem(ACCOUNT_KEY);
      else deps.storage?.setItem(ACCOUNT_KEY, accountId);
    } catch {
      // A blocked store: kept text is then not offered, and nothing is lost that was not already on screen.
    }
  };

  /** Removes every kept text of one account from this browser. */
  const forgetKept = (accountId: string) => {
    const storage = deps.storage;
    if (!storage) return;
    try {
      const mine: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key?.startsWith(`${KEPT_PREFIX}${accountId}:`)) mine.push(key);
      }
      for (const key of mine) storage.removeItem(key);
    } catch {
      // Nothing to clear.
    }
  };

  /** True when any text of the account is still kept here: unsaved text of any draft, in this tab or another. */
  const hasKept = (accountId: string | null): boolean => {
    const storage = deps.storage;
    if (!storage || !accountId) return false;
    try {
      for (let i = 0; i < storage.length; i += 1) {
        if (storage.key(i)?.startsWith(`${KEPT_PREFIX}${accountId}:`)) return true;
      }
    } catch {
      // A store that cannot be read holds nothing that could be lost by signing out.
    }
    return false;
  };

  /** Empties what this browser remembers of the signed-in account. */
  const forgetEverything = () => {
    const accountId = state.me?.accountId ?? readAccount();
    if (accountId) forgetKept(accountId);
    writeAccount(null);
    deps.forgetDrafts();
  };

  const session: Session = {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    account: () => state.me?.accountId ?? readAccount(),

    async check() {
      const asked = signOuts;
      let me: Me | null;
      try {
        me = await deps.fetchMe();
      } catch {
        if (asked !== signOuts) return;
        // Not knowing is not being signed out: nothing is emptied, and the person may try again.
        if (state.status === 'checking') set({ status: 'unreachable', me: null });
        return;
      }
      if (asked !== signOuts) return;
      if (!me) {
        if (state.status === 'signed_in') return session.refused();
        if (state.status !== 'ended') set({ status: 'signed_out', me: null });
        return;
      }
      // Another person signed in on this browser since. The earlier person's drafts in memory are not theirs to
      // see, and a save the earlier person was holding is not theirs to send: it would put that person's text
      // into the new person's account. The held work is dropped here (its text stays kept for its own account).
      const before = state.me?.accountId ?? readAccount();
      const samePerson = !before || before === me.accountId;
      if (!samePerson) {
        deps.forgetDrafts();
        work = null;
      }
      writeAccount(me.accountId);
      const again = state.status === 'ended' && samePerson;
      set({ status: 'signed_in', me });
      if (again) for (const run of againListeners) run();
    },

    refused() {
      // Only a person who was working is told their sign-in ended. The kept text and the screen stay as they are.
      if (state.status === 'signed_in') set({ status: 'ended', me: state.me });
      else if (state.status === 'checking' || state.status === 'unreachable') set({ status: 'signed_out', me: null });
    },

    async signedIn() {
      await session.check();
      if (state.status === 'signed_in') deps.channel?.post({ kind: 'signed_in' });
    },

    async signOut({ deleteUnsaved = false } = {}) {
      if (!deleteUnsaved) {
        await work?.flush().catch(() => undefined);
        // Unsaved text is not only what is on this screen: a draft left "not saved", or open in another tab, has
        // its text kept in the browser. Signing out would delete it, so it stops and asks, whichever draft it is.
        if (work?.hasUnsaved() || hasKept(state.me?.accountId ?? readAccount())) return 'unsaved';
      }
      signOuts += 1;
      try {
        await deps.endSession();
      } catch {
        // Still signed in at the API, so nothing here is emptied: the person can try again.
        return 'failed';
      }
      forgetEverything();
      work = null;
      set({ status: 'signed_out', me: null });
      deps.channel?.post({ kind: 'signed_out' });
      return 'signed_out';
    },

    watchUnsaved(next) {
      work = next;
    },

    onSignedInAgain(run) {
      againListeners.add(run);
      return () => againListeners.delete(run);
    },
  };

  deps.channel?.listen((message) => {
    if (message.kind === 'signed_in') {
      void session.check();
      return;
    }
    if (state.status !== 'signed_in' && state.status !== 'ended') return;
    // Signed out in another tab. That tab asked before deleting any unsaved text, of every draft and every tab,
    // so nothing is kept any more and this tab forgets too: it must not go on showing a draft it cannot save.
    signOuts += 1;
    deps.forgetDrafts();
    work = null;
    set({ status: 'signed_out', me: null });
  });

  return session;
}
