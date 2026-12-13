/**
 * The permission screen's choices, kept across a sign-in midway (failure audit, 9 Dec): a person whose sign-in ended
 * while the screen was open presses Allow, signs in again and comes back to the same request. What they chose (what
 * the assistant may do, where it may post, and the email box) comes back with it, instead of the screen's starting
 * choice.
 *
 * Kept in this tab's session storage under `builtiz:allow-choices:<account>`, the account that made the choices: only
 * ids and two yes-or-no answers. It is read once, by the account that comes back, and only for the same request;
 * every such key is removed at that read, so nothing of another account stays.
 */

export const ALLOW_CHOICES_KEY = 'builtiz:allow-choices:';

export interface KeptChoices {
  canPost: boolean;
  socialAccountIds: string[];
  /** The email box as ticked; null when the screen had no box (the setting could not be read). */
  emails: boolean | null;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Keeps the choices before the screen sends the person to sign in again. A browser that keeps nothing keeps nothing. */
export function keepChoices(storage: Storage | null, account: string, request: string, choices: KeptChoices): void {
  try {
    storage?.setItem(`${ALLOW_CHOICES_KEY}${account}`, JSON.stringify({ request, ...choices }));
  } catch {
    // Full, or turned off: the screen starts as usual.
  }
}

/**
 * The choices kept for this request by the account signed in now, with only the social accounts it can still choose
 * (all of them when those could not be read: never lost unseen); `null` when none were. Every kept key goes.
 */
export function takeChoices(storage: Storage | null, account: string, request: string, usable: readonly string[] | null): KeptChoices | null {
  if (!storage) return null;
  let kept: unknown = null;
  try {
    const raw = storage.getItem(`${ALLOW_CHOICES_KEY}${account}`);
    kept = raw === null ? null : JSON.parse(raw);
  } catch {
    kept = null;
  }
  forgetAll(storage);
  if (!isKept(kept) || kept.request !== request) return null;
  const socialAccountIds = usable === null ? kept.socialAccountIds : kept.socialAccountIds.filter((id) => usable.includes(id));
  return { canPost: kept.canPost, socialAccountIds, emails: kept.emails };
}

/**
 * A screen's reader of kept choices: what it took once, it gives again on another load of the same screen for the same
 * account and request (React runs a screen's first load twice in development, and the second read found nothing).
 */
export function choicesReader(): typeof takeChoices {
  let taken: { account: string; request: string; choices: KeptChoices } | null = null;
  return (storage, account, request, usable) => {
    const now = takeChoices(storage, account, request, usable);
    if (now) {
      taken = { account, request, choices: now };
      return now;
    }
    if (!taken || taken.account !== account || taken.request !== request) return null;
    const { choices } = taken;
    return usable === null ? choices : { ...choices, socialAccountIds: choices.socialAccountIds.filter((id) => usable.includes(id)) };
  };
}

function forgetAll(storage: Storage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(ALLOW_CHOICES_KEY)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

function isKept(value: unknown): value is KeptChoices & { request: string } {
  if (typeof value !== 'object' || value === null) return false;
  const kept = value as Record<string, unknown>;
  return (
    typeof kept.request === 'string' &&
    typeof kept.canPost === 'boolean' &&
    Array.isArray(kept.socialAccountIds) &&
    kept.socialAccountIds.every((id) => typeof id === 'string') &&
    (kept.emails === null || typeof kept.emails === 'boolean')
  );
}
