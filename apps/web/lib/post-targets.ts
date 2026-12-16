/**
 * Where a post goes: the social accounts a draft is set to post on, as plain code with tests (post-targets.test.ts).
 * The chips only show what this answers.
 *
 * The rules:
 * - A saved draft's set is the one the API holds (`draft.socialAccountIds`), oldest choice first. A new draft, or a
 *   saved one with an empty set, starts with the set chosen last in this browser. With none kept, a new draft starts
 *   on the one connected account when there is exactly one (`onlyAccount`); a saved one, and any other, on none.
 * - The first account connected while a draft is open, when the draft had none to choose from, is chosen on it once.
 * - Disconnected or unknown accounts are never in the set shown. One that needs reconnecting can be: its post
 *   then waits on hold.
 * - A press shows at once. The set is sent (one PUT that replaces the whole set) after the presses stop, one send
 *   at a time, and never while the draft has no id; once it has one, the set shown is sent if the API holds another.
 */

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';

type Choosable = Pick<SocialAccount, 'id' | 'state'> & { network?: SocialNetwork };

const canChoose = (accounts: readonly Choosable[], id: string) => accounts.some((account) => account.id === id && account.state !== 'disconnected');
const anyChoosable = (accounts: readonly Choosable[]) => accounts.some((account) => account.state !== 'disconnected');

/**
 * The one place to post, when there is exactly one: one account that can be chosen, and it is connected. One that
 * needs reconnecting is not chosen for the person, so a post never waits on hold unasked (Register 16 Dec).
 */
export function onlyAccount(accounts: readonly Choosable[]): string | null {
  const choosable = accounts.filter((account) => account.state !== 'disconnected');
  return choosable.length === 1 && choosable[0]!.state === 'connected' ? choosable[0]!.id : null;
}

/** The accounts a draft starts on. `saved`: the API's set for a saved draft, null for a new one; `last`: the set chosen last here. */
export function startingChoice(input: { saved: readonly string[] | null; last: readonly string[]; accounts: readonly Choosable[]; again?: boolean }): string[] {
  const { saved, last, accounts, again } = input;
  const keep = (ids: readonly string[]) => [...new Set(ids)].filter((id) => canChoose(accounts, id));
  // A saved draft keeps its own set. An empty one takes the set chosen last in this browser, like a new draft (a draft
  // from before sets, or every chip unticked), but never the one account picked for it (below).
  // Opened again on the same draft (another tab changed its set): the set as it now is, empty too ("None" there).
  if (saved !== null && (saved.length > 0 || again)) return keep(saved);
  const fromLast = keep(last);
  if (fromLast.length > 0) return fromLast;
  // With nothing kept in this browser either, a saved draft on no account stays on none: the one account is chosen
  // for a new draft only (review of #218). Dropped on the Calendar, it does go there (`dropChoice`).
  if (saved !== null) return [];
  // Nothing kept in this browser: exactly one connected account is the one place to post, so the draft starts on it
  // (Register 16 Dec). With two or more, or none, no account, so a first post never goes anywhere the person did not
  // pick; one press on All picks every network (Register 15 Dec, "new draft starts on none", replacing 24 Nov's every account).
  const only = onlyAccount(accounts);
  return only ? [only] : [];
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
/** What the chips do when the open draft's state changes: nothing, open on a draft, or take the id a first save gave. */
export type OpenStep =
  | { kind: 'none' }
  | { kind: 'open'; key: string; draftId: string | null; saved: readonly string[] | null; again?: true }
  | { kind: 'saved'; key: string; draftId: string; saved: readonly string[]; openNewFirst: boolean };

/**
 * The rules for opening the chips on a draft (`lib/use-post-targets.ts` only follows them):
 * - Nothing until the draft and the accounts are read.
 * - A new post that just got its id keeps the chips as they are (the set shown is sent once the API has the draft),
 *   also when its first save landed before the accounts were read: it still starts as a new post.
 * - Opened on a draft already: when another tab changed its set and nothing waits to be sent here, the API's set shows,
 *   an empty one too. `openedWith` is the set this tab last knew the API to hold: what it opened with, then what each
 *   of its own sends answered, so its own change coming back in a save is never read as another tab's.
 */
export function openStep(input: {
  opened: string | null;
  openedWith: readonly string[] | null;
  /** Every set this tab knew the API to hold since it opened the draft: a save still answering one of them is old news, not another tab. */
  known?: readonly (readonly string[])[];
  startedNew: boolean;
  ready: boolean;
  exists: boolean;
  id: string | null;
  saved: readonly string[] | null;
  unsent: boolean;
}): OpenStep {
  const { opened, openedWith, startedNew, ready, exists, id, saved, unsent, known = [] } = input;
  if (!ready) return { kind: 'none' };
  if (exists && (!id || saved === null)) return { kind: 'none' };
  const key = exists ? id! : 'new';
  if (opened === key) {
    if (exists && saved && openedWith && !sameSet(openedWith, saved) && !known.some((set) => sameSet(set, saved)) && !unsent) return { kind: 'open', key, draftId: id, saved, again: true };
    return { kind: 'none' };
  }
  if ((opened === 'new' || (opened === null && startedNew)) && exists && id) return { kind: 'saved', key: id, draftId: id, saved: saved ?? [], openNewFirst: opened === null };
  return { kind: 'open', key, draftId: exists ? id : null, saved: exists ? saved : null };
}

/** A network where an account that was on is now off: the one kept and the ones taken off. */
export interface Replaced {
  network: SocialNetwork;
  kept: string;
  off: string[];
}

/** A network where an account holds a post of this draft, so the other accounts asked for it were not chosen. */
export interface Refused {
  network: SocialNetwork;
  /** The account whose post holds the network. */
  held: string;
  /** The accounts asked for and not chosen. */
  asked: string[];
}

/**
 * The accounts that hold a post of this draft on a network that takes one account per post: any post not failed
 * and not canceled (waiting, on hold, posting, posted), as Schedule counts them (posts.ts, `refuseTwoOnOne`).
 */
export function heldAccounts(posts: ReadonlyArray<{ state: string; socialAccount: { id: string } | null }>): string[] {
  return posts.flatMap((post) => (post.socialAccount && post.state !== 'failed' && post.state !== 'canceled' ? [post.socialAccount.id] : []));
}

/**
 * A network that takes one account per post (X): of its accounts in `next`, only one stays. An account holding a
 * post of this draft (`held`) always stays, chosen or not, and the others asked for are refused, since its post
 * stays too. Else the one just chosen (not in `before`) stays, else the newest. Answers the set, each network where
 * an account was replaced, and each where one was refused.
 */
export function keepOnePerPost(
  next: readonly string[],
  before: readonly string[],
  accounts: readonly Choosable[],
  held: readonly string[] = [],
): { ids: string[]; replaced: Replaced[]; refused: Refused[] } {
  const networkOf = (id: string) => accounts.find((account) => account.id === id)?.network;
  const replaced: Replaced[] = [];
  const refused: Refused[] = [];
  let ids = [...next];
  for (const network of new Set([...ids, ...held].map(networkOf))) {
    if (!network || !RULES[network].onePerPost) continue;
    const mine = ids.filter((id) => networkOf(id) === network);
    const holder = held.find((id) => networkOf(id) === network);
    if (holder) {
      ids = ids.filter((id) => networkOf(id) !== network || id === holder);
      // Said only for an account just asked for: one already in the set before is not news.
      const asked = mine.filter((id) => id !== holder && !before.includes(id));
      if (asked.length > 0) refused.push({ network, held: holder, asked });
      continue;
    }
    if (mine.length < 2) continue;
    const keep = [...mine].reverse().find((id) => !before.includes(id)) ?? mine.at(-1)!;
    ids = ids.filter((id) => networkOf(id) !== network || id === keep);
    // Said only when an account that was on is now off: two asked at once, with none on before, replace nothing.
    const off = mine.filter((id) => id !== keep && before.includes(id));
    if (off.length > 0) replaced.push({ network, kept: keep, off });
  }
  return { ids, replaced, refused };
}

/** Said when a second account on such a network replaced the first: which one the post goes to now, and which not. */
export function onePerPostWords(network: SocialNetwork, kept: string, off: string): string {
  return `${RULES[network].name} takes one account per post. This post now goes to ${kept}, not ${off}.`;
}

/** Said when another account on such a network was not chosen because one holds this post: by the state of its post. */
export function heldOnePerPostWords(network: SocialNetwork, asked: string, held: string, state: string): string {
  const { name } = RULES[network];
  if (state === 'scheduled' || state === 'on_hold') return `${name} takes one account per post. To post as ${asked}, first take this post off ${held}.`;
  if (state === 'posted') return `${name} takes one account per post. This post is already on ${name} as ${held}.`;
  return `${name} takes one account per post. ${held} is posting this now.`;
}

/** The set after a chip is pressed: added at the end (the newest choice), or taken away. */
export function toggled(chosen: readonly string[], id: string): string[] {
  return chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id];
}

export interface ChoiceDeps {
  /** PUT …/social-accounts: replaces the draft's whole set. */
  send(draftId: string, ids: readonly string[]): Promise<unknown>;
  /** Keeps the set chosen last in this browser, for the next new draft. */
  remember(ids: readonly string[]): void;
  /** How long presses must stop before the set is sent. */
  sendAfterMs?: number;
  /** Waits before a failed send is tried again by itself. */
  retryAfterMs?: number[];
  /** Told when a choice replaced an account on a network that takes one per post (X), so the screen says so. */
  replaced?: (replaced: Replaced) => void;
  /** The accounts holding a post of this draft (`heldAccounts`), read at each choice: their network keeps them. */
  held?: () => readonly string[];
  /** Told when another account of such a network was not chosen, because one holds this post. */
  refused?: (refused: Refused) => void;
}

export interface AccountChoice {
  /** The set the chips show, oldest choice first. */
  chosen(): string[];
  /** True while the set shown is not the one the API holds yet. */
  unsent(): boolean;
  subscribe(listener: () => void): () => void;
  /** A draft opened: its id (null for a new one), the API's set (null for a new one), the set chosen last, the accounts. */
  open(input: { draftId: string | null; saved: readonly string[] | null; last: readonly string[]; accounts: readonly Choosable[]; again?: boolean }): void;
  /** The social accounts read again: any that can no longer be chosen leave the set shown. */
  accounts(list: readonly Choosable[]): void;
  toggle(id: string): void;
  /**
   * A whole set at once (a network, All, None, Undo): ids that cannot be chosen are dropped, the order is kept.
   * `remember: false` for a change the person did not choose (the left-out networks un-chosen once a post is made),
   * so the next new draft still starts on the set they chose.
   */
  set(ids: readonly string[], options?: { remember?: boolean }): void;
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
  /** The draft had an account to choose from: the first one connected later is then the person's to tick. */
  let hadChoice = false;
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
      let refused = false;
      try {
        await deps.send(id, ids);
        if (draftId === id) held = ids;
        retries = 0;
      } catch (error) {
        // Refused (400): the same set would be refused again. The set shown goes back to the one the API holds.
        refused = (error as { status?: unknown } | null)?.status === 400;
        if (refused) {
          if (draftId === id && held) chosen = [...held];
          retries = 0;
        }
        const wait = refused ? undefined : retryAfterMs[retries];
        if (wait !== undefined) {
          retries += 1;
          later(wait);
        }
      } finally {
        running = null;
      }
      tell();
      // Presses made during the send go in the next one.
      if (!refused && draftId === id && waiting() && retries === 0) return send();
    })();
    return running;
  }

  function choose(asked: string[], remember = true): void {
    const { ids: next, replaced, refused } = keepOnePerPost(asked, chosen, known, deps.held?.() ?? []);
    for (const one of refused) deps.refused?.(one);
    if (sameSet(next, chosen)) return;
    chosen = next;
    for (const one of replaced) deps.replaced?.(one);
    // An empty set is never remembered: the next new draft starts where the person last chose something.
    if (remember && chosen.length > 0) deps.remember(chosen);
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
      hadChoice = anyChoosable(known);
      held = input.saved === null ? null : [...input.saved];
      // A draft never starts on two accounts of a network that takes one per post (X): the newest stays.
      chosen = keepOnePerPost(startingChoice(input), [], known, deps.held?.() ?? []).ids;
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
      // The first account connected while this draft is open, from a form over it: chosen once, as a new draft would
      // start on it. Not remembered: the person did not pick it, so the next draft still starts by the same rule.
      if (hadChoice) return;
      hadChoice = anyChoosable(known);
      const only = onlyAccount(known);
      if (only && chosen.length === 0) choose([only], false);
    },
    toggle: (id) => {
      if (!chosen.includes(id) && !canChoose(known, id)) return;
      choose(toggled(chosen, id));
    },
    set: (ids, options) => {
      const next = [...new Set(ids)].filter((id) => canChoose(known, id));
      if (sameSet(next, chosen)) return;
      choose(next, options?.remember ?? true);
    },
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
  /** It has a post that is waiting or went out: a press takes a waiting one off (with Undo), and cannot take back one that started. */
  locked: boolean;
  /** The state of that post, or null. */
  postState: string | null;
}

type ChipAccount = Pick<SocialAccount, 'id' | 'state'> & { network?: SocialNetwork };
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
      // On a network that takes one account per post (X), a post on hold holds it too (as Schedule counts it): its
      // chip is locked, so a press takes that post off with Undo and the other account can then be chosen.
      const holds = (post: ChipPost) => livePost(post) || (post.state === 'on_hold' && !!account.network && !!RULES[account.network].onePerPost);
      const live = posts.find((post) => post.socialAccount?.id === account.id && holds(post));
      return { account, pressed: !!live || chosen.includes(account.id), locked: !!live, postState: live?.state ?? null };
    })
    .filter(({ account, locked }) => locked || account.state !== 'disconnected');
}

/**
 * Where a draft dropped on the Calendar goes: its own set, or, when it has none (a draft written before posts could
 * go to several accounts, or never given one), the set chosen last. The dialog names it before the press.
 */
export function dropChoice<T extends Choosable>(saved: readonly string[], last: readonly string[], accounts: readonly T[]): T[] {
  // Dropped on a time, a draft with no set must go somewhere: it goes where a new draft would start.
  const ids = startingChoice({ saved: saved.length > 0 ? saved : null, last, accounts });
  return ids.flatMap((id) => accounts.filter((account) => account.id === id));
}

/** Said when a chip takes its account off a waiting post, with Undo. */
export function takenOffWords(networkName: string): string {
  return `This post will not go to ${networkName}.`;
}

/** Said when a chip is pressed whose account is posting this post or has posted it: nothing can take it back. */
export function lockedChipWords(networkName: string, state: string): string {
  return state === 'posted' ? `This post is already on ${networkName}.` : `${networkName} is posting this now.`;
}

/** Said to a screen reader with a chip whose account already has this post, before any press. */
export function chipPostWords(state: string): string {
  if (state === 'posted') return 'posted';
  if (state === 'scheduled' || state === 'on_hold') return 'scheduled, press to take it off';
  return 'posting now';
}
