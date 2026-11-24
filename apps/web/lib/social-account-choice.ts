import { SOCIAL_ACCOUNT_PREFIX } from './browser-keys';

/**
 * The social accounts a Builtiz account chose for its posts, kept in this browser under that account's own key:
 * the one chosen last (where a new post starts), and the one chosen for each draft (where that draft stays), for
 * the 200 drafts chosen for most recently. It holds only ids. It is read only for its own account, it stays after
 * a sign-out, and an id that can no longer be chosen is ignored by the reader (lib/social-accounts.ts
 * `chosenAccount`). Plain code with tests (social-account-choice.test.ts).
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface Choices {
  /** The social account chosen last, in any draft. */
  last: string | null;
  /** The social account chosen for each draft, by the draft's id; the most recent choice is the last key. */
  drafts: Record<string, string>;
}

/** How many drafts keep a choice of their own. */
export const KEPT_DRAFTS = 200;

const ID = /^[0-9a-f-]{36}$/i;
const keyOf = (account: string) => `${SOCIAL_ACCOUNT_PREFIX}${account}`;
const none = (): Choices => ({ last: null, drafts: {} });

/** What is kept for an account. Anything that is not an id is dropped; the plain id kept before 22 Nov is read as the last choice. */
export function readChoices(storage: Store | null, account: string | null): Choices {
  if (!storage || !account) return none();
  let kept: string | null;
  try {
    kept = storage.getItem(keyOf(account));
  } catch {
    return none();
  }
  if (!kept) return none();
  if (ID.test(kept)) return { last: kept, drafts: {} };
  let value: unknown;
  try {
    value = JSON.parse(kept);
  } catch {
    return none();
  }
  if (typeof value !== 'object' || value === null) return none();
  const { last, drafts } = value as { last?: unknown; drafts?: unknown };
  const choices = none();
  if (typeof last === 'string' && ID.test(last)) choices.last = last;
  if (typeof drafts === 'object' && drafts !== null) {
    for (const [draftId, id] of Object.entries(drafts).slice(-KEPT_DRAFTS)) {
      if (ID.test(draftId) && typeof id === 'string' && ID.test(id)) choices.drafts[draftId] = id;
    }
  }
  return choices;
}

/**
 * The choices after one more: it is the last one, and the draft's own when the draft has an id (a new draft gets
 * its entry once it is saved). The draft moves to the end, and the oldest entries beyond 200 are dropped.
 */
export function withChoice(choices: Choices, socialAccountId: string, draftId: string | null): Choices {
  if (!ID.test(socialAccountId)) return choices;
  const drafts = { ...choices.drafts };
  if (draftId && ID.test(draftId)) {
    delete drafts[draftId];
    drafts[draftId] = socialAccountId;
  }
  const kept = Object.entries(drafts).slice(-KEPT_DRAFTS);
  return { last: socialAccountId, drafts: Object.fromEntries(kept) };
}

/**
 * Remembers a choice. What the browser holds is read first, so a choice made in another tab is kept. Answers
 * the choices as they are now, also when the browser could not keep them (they then last for this screen only).
 */
export function rememberChoice(storage: Store | null, account: string | null, socialAccountId: string, draftId: string | null, known: Choices = none()): Choices {
  const before = storage && account ? readChoices(storage, account) : known;
  // A blocked store answers nothing: what this screen knows is kept instead.
  const base = before.last === null && Object.keys(before.drafts).length === 0 ? known : before;
  const next = withChoice(base, socialAccountId, draftId);
  if (!storage || !account || next === base) return next;
  try {
    // The set chosen last (`chosen`) is kept as it is.
    const chosen = storedSet(storage, account);
    storage.setItem(keyOf(account), JSON.stringify(chosen === null ? next : { ...next, chosen }));
  } catch {
    // A full or blocked store: the choice lasts for this screen only.
  }
  return next;
}

/** The set kept for an account, or null when none was kept as a set (the older single choice may be). */
function storedSet(storage: Store, account: string): string[] | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(keyOf(account)) ?? 'null');
    if (typeof value !== 'object' || value === null || !Array.isArray((value as { chosen?: unknown }).chosen)) return null;
    const ids = ((value as { chosen: unknown[] }).chosen).filter((id): id is string => typeof id === 'string' && ID.test(id));
    return [...new Set(ids)];
  } catch {
    return null;
  }
}

/**
 * The social accounts chosen last, oldest choice first: where a new post starts now that a post can go to several.
 * The single choice kept before reads as a list of one. Ids that can no longer be chosen are left out by the reader
 * (lib/post-targets.ts).
 */
export function readLastSet(storage: Store | null, account: string | null): string[] {
  if (!storage || !account) return [];
  const set = storedSet(storage, account);
  if (set !== null) return set;
  const { last } = readChoices(storage, account);
  return last ? [last] : [];
}

/** Remembers the set chosen last for an account. Answers it, also when the browser could not keep it. */
export function rememberLastSet(storage: Store | null, account: string | null, ids: readonly string[]): string[] {
  const chosen = [...new Set(ids.filter((id) => ID.test(id)))];
  if (!storage || !account) return chosen;
  try {
    const { last, drafts } = readChoices(storage, account);
    storage.setItem(keyOf(account), JSON.stringify({ last: chosen.at(-1) ?? last, drafts, chosen }));
  } catch {
    // A full or blocked store: the choice lasts for this screen only.
  }
  return chosen;
}
