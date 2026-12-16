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
import { ACCOUNT_KEY, KEPT_PREFIX, NOBODY, SIGN_UP_PLACE_KEY } from './browser-keys';
import { keptTitles } from './kept-text';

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

export type SignOutResult = 'signed_out' | 'unsaved' | 'uploading' | 'failed';

/**
 * What one check learned. A screen that was already "signed out" cannot tell "nobody" from "no answer" by the
 * status alone. `dropped` is an answer asked before a sign-out, which no longer counts.
 */
export type CheckResult = 'signed_in' | 'nobody' | 'unreachable' | 'dropped';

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
  /** How many files, on any draft, are still on their way to it. Signing out stops them. */
  uploading?(): number;
}

export type SessionMessage = { kind: 'signed_out' } | { kind: 'signed_in'; accountId: string };

export { ACCOUNT_KEY, KEPT_PREFIX };

export interface Session {
  state(): SessionState;
  subscribe(listener: () => void): () => void;
  /** Asks the API who is signed in. Safe to call again. */
  check(): Promise<CheckResult>;
  /** The account whose kept text this browser holds, or null when nobody is signed in here. */
  account(): string | null;
  /** True while this tab and the browser both still say `owner` is signed in. A draft's saver asks before every call. */
  stillSignedInAs(owner: string | null): boolean;
  /** The titles of the drafts whose unsaved text signing out would delete, in this tab or another. */
  unsavedTitles(): string[];
  /** True when signing out would delete text: on this screen, or kept for any draft of the account. */
  hasUnsaved(): boolean;
  /** False when this browser cannot keep anything: unsaved text then lives only on the screen. */
  keepsText(): boolean;
  /** An API call was refused for not being signed in. */
  refused(): void;
  /** The person signed in (again). Sends whatever waited. */
  signedIn(): Promise<CheckResult>;
  /**
   * Signs out. Saves first; if text is still not saved it answers `unsaved`
   * and changes nothing, unless `deleteUnsaved` says to go on. Then, while a file is still uploading, it answers
   * `uploading` and changes nothing, unless `stopUploads` (or `deleteUnsaved`, whose question names them too) says to go on.
   */
  signOut(options?: { deleteUnsaved?: boolean; stopUploads?: boolean }): Promise<SignOutResult>;
  /** How many files are still uploading: signing out stops them. */
  uploading(): number;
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

/** How long sign-out waits for the open draft's save. */
const FLUSH_WITHIN_MS = 5_000;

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

  /** What the browser's storage says, as written: an account's id, "nobody" after a sign-out, or nothing at all. */
  const readRaw = (): string | null => {
    try {
      return deps.storage?.getItem(ACCOUNT_KEY) ?? null;
    } catch {
      return null;
    }
  };
  const readAccount = (): string | null => {
    const raw = readRaw();
    return raw === NOBODY ? null : raw;
  };
  /** True when someone signed out on this browser, in this tab or another. Cleared storage does not say this. */
  const signedOutHere = () => readRaw() === NOBODY;
  /**
   * False when the browser cannot keep anything (storage switched off, blocked or full). The app must still work
   * then: drafts open and save, only text is not kept for later, and the browser's storage is not asked who is
   * signed in, because it cannot say.
   */
  let storageWorks = true;
  const writeAccount = (accountId: string | null) => {
    try {
      deps.storage?.setItem(ACCOUNT_KEY, accountId ?? NOBODY);
    } catch {
      // A blocked store: kept text is then not offered, and nothing is lost that was not already on screen.
    }
    storageWorks = readRaw() === (accountId ?? NOBODY);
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

  /**
   * Empties what this browser remembers of the signed-in account. "Nobody" is written first: a draft's saver in
   * another tab asks the browser before every write, so from then on it cannot write the text back.
   */
  const forgetEverything = () => {
    const accountId = state.me?.accountId ?? readAccount();
    writeAccount(null);
    if (accountId) forgetKept(accountId);
    // The email and place kept for a sign-up on this browser go too: the next person here sees neither.
    try {
      deps.storage?.removeItem(SIGN_UP_PLACE_KEY);
    } catch {
      // Nothing kept.
    }
    deps.forgetDrafts();
  };

  const session: Session = {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    account: () => state.me?.accountId ?? readAccount(),
    // Asked of the browser as well as of this tab: another tab may have signed someone else in, or signed out,
    // and this tab may not have heard yet. Both must still say the owner.
    stillSignedInAs: (owner) =>
      Boolean(owner) &&
      state.status !== 'signed_out' &&
      // The browser must not say someone else, or a sign-out. Storage that was cleared says nothing, and a person
      // whose storage was cleared can still save: the API checks every call against the cookie anyway.
      (!storageWorks || readRaw() === null || readRaw() === owner) &&
      (state.me?.accountId ?? owner) === owner,
    unsavedTitles: () => keptTitles(deps.storage, state.me?.accountId ?? readAccount()),
    keepsText: () => Boolean(deps.storage) && storageWorks,
    hasUnsaved: () => Boolean(work?.hasUnsaved()) || session.unsavedTitles().length > 0,

    async check() {
      const asked = signOuts;
      let me: Me | null;
      try {
        me = await deps.fetchMe();
      } catch {
        if (asked !== signOuts) return 'dropped';
        // Not knowing is not being signed out: nothing is emptied, and the person may try again.
        if (state.status === 'checking') set({ status: 'unreachable', me: null });
        return 'unreachable';
      }
      if (asked !== signOuts) return 'dropped';
      if (!me) {
        // Nobody is signed in. If the browser says someone signed out here, that was another tab, which already
        // asked about any unsaved text: this tab forgets too. Otherwise the sign-in only ended, and nothing is
        // emptied. Storage that was merely cleared is not a sign-out.
        if (state.status === 'signed_in' && storageWorks && signedOutHere()) {
          deps.forgetDrafts();
          work = null;
          set({ status: 'signed_out', me: null });
          return 'nobody';
        }
        if (state.status === 'signed_in') session.refused();
        else if (state.status !== 'ended') set({ status: 'signed_out', me: null });
        return 'nobody';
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
      // The browser's other tabs are told when the account changes here, however the sign-in happened (a password
      // in this tab, or coming back from another account's sign-in page, which is a fresh page load).
      // Where the browser cannot keep anything, "changed" is judged by this tab alone, so two tabs never keep
      // telling each other about a change that is none.
      const changedForBrowser = (storageWorks ? readAccount() : state.me?.accountId) !== me.accountId;
      writeAccount(me.accountId);
      const again = state.status === 'ended' && samePerson;
      const newHere = state.status !== 'signed_in';
      set({ status: 'signed_in', me });
      // Also whenever this tab was not signed in before: a sign-in made on a fresh page (a password reset in a new
      // tab, coming back from Google) closes the "sign in again" dialog in the tab where the person was working.
      // Tabs already signed in as this account ignore it, so tabs never keep asking each other.
      if (changedForBrowser || newHere) deps.channel?.post({ kind: 'signed_in', accountId: me.accountId });
      if (again) for (const run of againListeners) run();
      return 'signed_in';
    },

    refused() {
      // Only a person who was working is told their sign-in ended. The kept text and the screen stay as they are.
      if (state.status === 'signed_in') set({ status: 'ended', me: state.me });
      else if (state.status === 'checking' || state.status === 'unreachable') set({ status: 'signed_out', me: null });
    },

    signedIn: () => session.check(),

    async signOut({ deleteUnsaved = false, stopUploads = false } = {}) {
      if (!deleteUnsaved) {
        // The save gets a few seconds. A save that hangs must not make Sign out do nothing.
        await Promise.race([work?.flush().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, FLUSH_WITHIN_MS))]);
        // Unsaved text is not only what is on this screen: a draft left "not saved", or open in another tab, has
        // its text kept in the browser. Signing out would delete it, so it stops and asks, whichever draft it is.
        if (session.hasUnsaved()) return 'unsaved';
        // A file still on its way is lost too: closing the tab asks first, so signing out does as well.
        if (!stopUploads && session.uploading() > 0) return 'uploading';
      }
      signOuts += 1;
      try {
        await deps.endSession();
      } catch {
        // Still signed in at the API, so nothing here is emptied: the person can try again.
        return 'failed';
      }
      // Again, for a check that was asked while the sign-out itself was on its way.
      signOuts += 1;
      forgetEverything();
      work = null;
      set({ status: 'signed_out', me: null });
      deps.channel?.post({ kind: 'signed_out' });
      return 'signed_out';
    },

    uploading: () => deps.uploading?.() ?? 0,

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
      if (state.status === 'signed_in' && state.me?.accountId === message.accountId) return;
      void session.check();
      return;
    }
    // An answer still on its way from before this sign-out is no longer true, whatever this tab was doing.
    if (state.status !== 'signed_in' && state.status !== 'ended') {
      signOuts += 1;
      // A tab that was still asking has its answer dropped, so it is told here: nobody is signed in.
      if (state.status === 'checking') set({ status: 'signed_out', me: null });
      return;
    }
    // Signed out in another tab. That tab asked before deleting any unsaved text, of every draft and every tab,
    // so nothing is kept any more and this tab forgets too: it must not go on showing a draft it cannot save.
    signOuts += 1;
    deps.forgetDrafts();
    work = null;
    set({ status: 'signed_out', me: null });
  });

  return session;
}
