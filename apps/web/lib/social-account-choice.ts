import { SOCIAL_ACCOUNT_PREFIX } from './browser-keys';

/**
 * The social accounts a Builtiz account chose last, kept in this browser under that account's own key: the set a
 * new post starts on (a draft's own set is in the API since 24 Nov). The single id kept before, and the per-draft
 * choices of that time, are read as a set of one and dropped at the next write. It holds only ids. It is read only for its own account, it stays after
 * a sign-out, and an id that can no longer be chosen is ignored by the reader (`readLastSet`, whose ids
 * lib/post-targets.ts `startingChoice` checks). Plain code with tests (social-account-choice.test.ts).
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface Choices {
  /** The social account chosen last, in any draft. */
  last: string | null;
  /** The social account chosen for each draft, by the draft's id; the most recent choice is the last key. */
  drafts: Record<string, string>;
}

/** How many drafts' own choices are read (kept by the single chip before 24 Nov; never written now). */
const KEPT_DRAFTS = 200;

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
    // Only the set is written now; `drafts`, kept by the single chip before, is dropped at this write.
    const { last } = readChoices(storage, account);
    storage.setItem(keyOf(account), JSON.stringify({ last: chosen.at(-1) ?? last, chosen }));
  } catch {
    // A full or blocked store: the choice lasts for this screen only.
  }
  return chosen;
}
