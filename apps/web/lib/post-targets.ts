/**
 * Where a post goes: the social accounts a draft is set to post on, as plain code with tests (post-targets.test.ts).
 * The chips only show what this answers.
 *
 * The rules:
 * - A saved draft's set is the one the API holds (`draft.socialAccountIds`), oldest choice first. A new draft
 *   starts with the set chosen last in this browser; with none, and exactly one connected account, on that one.
 * - Disconnected or unknown accounts are never in the set shown. One that needs reconnecting can be: its post
 *   then waits on hold.
 * - A press shows at once. The set is sent (one PUT that replaces the whole set) after the presses stop, one send
 *   at a time, and never while the draft has no id; once it has one, the set shown is sent if the API holds another.
 */

import type { SocialAccount } from '@builtiz/contracts';

type Choosable = Pick<SocialAccount, 'id' | 'state'>;

const canChoose = (accounts: readonly Choosable[], id: string) => accounts.some((account) => account.id === id && account.state !== 'disconnected');

/** The accounts a draft starts on. `saved`: the API's set for a saved draft, null for a new one; `last`: the set chosen last here. */
export function startingChoice(input: { saved: readonly string[] | null; last: readonly string[]; accounts: readonly Choosable[] }): string[] {
  const { saved, last, accounts } = input;
  const keep = (ids: readonly string[]) => [...new Set(ids)].filter((id) => canChoose(accounts, id));
  // A saved draft keeps its own set, also an empty one the person cleared.
  if (saved !== null) return keep(saved);
  const fromLast = keep(last);
  if (fromLast.length > 0) return fromLast;
  const connected = accounts.filter((account) => account.state === 'connected');
  return connected.length === 1 ? [connected[0]!.id] : [];
}

/** The set after a chip is pressed: added at the end (the newest choice), or taken away. */
export function toggled(chosen: readonly string[], id: string): string[] {
  return chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id];
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

export interface ChoiceDeps {
  /** PUT …/social-accounts: replaces the draft's whole set. */
  send(draftId: string, ids: readonly string[]): Promise<unknown>;
  /** Keeps the set chosen last in this browser, for the next new draft. */
  remember(ids: readonly string[]): void;
  /** How long presses must stop before the set is sent. */
  sendAfterMs?: number;
  /** Waits before a failed send is tried again by itself. */
  retryAfterMs?: number[];
}

export interface AccountChoice {
  /** The set the chips show, oldest choice first. */
  chosen(): string[];
  /** True while the set shown is not the one the API holds yet. */
  unsent(): boolean;
  subscribe(listener: () => void): () => void;
  /** A draft opened: its id (null for a new one), the API's set (null for a new one), the set chosen last, the accounts. */
  open(input: { draftId: string | null; saved: readonly string[] | null; last: readonly string[]; accounts: readonly Choosable[] }): void;
  /** The social accounts read again: any that can no longer be chosen leave the set shown. */
  accounts(list: readonly Choosable[]): void;
  toggle(id: string): void;
  /** "Clear": nothing chosen. */
  clear(): void;
  /** The draft was saved: its id, and the set the API answered. */
  saved(draftId: string, apiIds: readonly string[]): void;
  /** Sends what waits now, so Schedule reads the set shown. */
  flush(): Promise<void>;
}

const DEFAULT_SEND_AFTER_MS = 600;
const DEFAULT_RETRY_AFTER_MS = [2_000, 5_000, 15_000];

export function createAccountChoice(deps: ChoiceDeps): AccountChoice {
  const sendAfterMs = deps.sendAfterMs ?? DEFAULT_SEND_AFTER_MS;
  const retryAfterMs = deps.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS;
  let draftId: string | null = null;
  let chosen: string[] = [];
  /** The set the API holds, as far as this tab knows; null for a draft the API does not have yet. */
  let held: string[] | null = null;
  let known: readonly Choosable[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let retries = 0;
  const listeners = new Set<() => void>();

  const tell = () => {
    for (const listener of listeners) listener();
  };
  const waiting = () => draftId !== null && held !== null && !sameSet(chosen, held);

  function later(ms: number): void {
    clearTimeout(timer);
    timer = setTimeout(() => void send(), ms);
  }

  function send(): Promise<void> {
    if (running) return running;
    clearTimeout(timer);
    if (!waiting()) return Promise.resolve();
    const id = draftId as string;
    const ids = [...chosen];
    running = (async () => {
      try {
        await deps.send(id, ids);
        if (draftId === id) held = ids;
        retries = 0;
      } catch {
        const wait = retryAfterMs[retries];
        if (wait !== undefined) {
          retries += 1;
          later(wait);
        }
      } finally {
        running = null;
      }
      tell();
      // Presses made during the send go in the next one.
      if (draftId === id && waiting() && retries === 0) return send();
    })();
    return running;
  }

  function choose(next: string[]): void {
    chosen = next;
    deps.remember(chosen);
    retries = 0;
    tell();
    if (waiting()) later(sendAfterMs);
    else clearTimeout(timer);
  }

  return {
    chosen: () => chosen,
    unsent: waiting,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open(input) {
      clearTimeout(timer);
      draftId = input.draftId;
      known = input.accounts;
      held = input.saved === null ? null : [...input.saved];
      chosen = startingChoice(input);
      retries = 0;
      tell();
    },
    accounts(list) {
      known = list;
      const kept = chosen.filter((id) => canChoose(known, id));
      if (kept.length !== chosen.length) {
        chosen = kept;
        tell();
      }
    },
    toggle: (id) => {
      if (!chosen.includes(id) && !canChoose(known, id)) return;
      choose(toggled(chosen, id));
    },
    clear: () => choose([]),
    saved(id, apiIds) {
      if (draftId !== null && draftId !== id) return;
      const first = draftId === null;
      draftId = id;
      // The answer of a save is older than a send that is running or waits: only a first save says what the API holds.
      if (first || held === null) held = [...apiIds];
      if (waiting() && !running) later(first ? 0 : sendAfterMs);
    },
    flush: () => send(),
  };
}

/** A chip above the words: one per social account that can be chosen, or that already has a post of this draft. */
export interface ChipState<T> {
  account: T;
  /** Shown pressed: chosen, or it already has a post. */
  pressed: boolean;
  /** It has a post that is waiting or went out: its chip cannot be taken off (Move to drafts takes the post off). */
  locked: boolean;
}

type ChipAccount = Pick<SocialAccount, 'id' | 'state'>;
type ChipPost = { state: string; socialAccount: { id: string } | null };

/** A post that waits for its time or went out; a failed one or one on hold is scheduled again by the next press. */
const livePost = (post: ChipPost) => post.state !== 'failed' && post.state !== 'on_hold';

/**
 * The chips, in the list's order: every account that can be chosen (connected, or needing reconnecting), and an
 * account that is disconnected only while this draft has a live post on it, so a chip never hides a post.
 */
export function chipStates<T extends ChipAccount>(accounts: readonly T[], chosen: readonly string[], posts: readonly ChipPost[] = []): ChipState<T>[] {
  return accounts
    .map((account) => {
      const locked = posts.some((post) => post.socialAccount?.id === account.id && livePost(post));
      return { account, pressed: locked || chosen.includes(account.id), locked };
    })
    .filter(({ account, locked }) => locked || account.state !== 'disconnected');
}

/**
 * Where a draft dropped on the Calendar goes: its own set, or, when it has none (a draft written before posts could
 * go to several accounts, or never given one), the set chosen last. The dialog names it before the press.
 */
export function dropChoice<T extends Choosable>(saved: readonly string[], last: readonly string[], accounts: readonly T[]): T[] {
  const ids = startingChoice({ saved: saved.length > 0 ? saved : null, last, accounts });
  return ids.flatMap((id) => accounts.filter((account) => account.id === id));
}

/** Said when a locked chip is pressed: why it stays, and the way to take the account off. */
export function lockedChipWords(networkName: string): string {
  return `${networkName} already has this post. To take it off, move the post to drafts.`;
}
