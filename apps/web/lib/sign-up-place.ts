import { SIGN_UP_PLACE_KEY } from './browser-keys';
import { nextPlace } from './next-place';

export { SIGN_UP_PLACE_KEY };

/**
 * Where a new person was going when they made an account: an AI assistant's Allow screen, most often. Plain code with
 * tests (sign-up-place.test.ts).
 *
 * The place rides in the sign-in screens' addresses (`?next=`) from Sign in to Create account, Check email and back.
 * The confirmation email's link never carries it: the API alone says where an emailed link leads, so a stranger
 * cannot make Builtiz email a link that ends on their own Allow request (apps/api/src/sign-in/auth.ts). That link
 * opens in a new tab, so this browser keeps the place under one key for the email that made the account, for as long
 * as the link works (1 day). It is used once, by that email's sign-in, and then forgotten. Every place, kept or read,
 * goes through `nextPlace`: only a place in this app.
 */

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const DAY = 24 * 60 * 60 * 1000;

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A sign-in screen's address with the place to go after it, when there is one in this app. */
export function withNext(path: string, next: string | null | undefined): string {
  const place = nextPlace(next);
  if (place === '/') return path;
  return `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(place)}`;
}

/** Kept when an account is made and its email must be confirmed first: the email, and the place when there is one. */
export function keepSignUpPlace(storage: Store | null, email: string, next: string | null | undefined, now: number): void {
  const place = nextPlace(next);
  try {
    storage?.setItem(SIGN_UP_PLACE_KEY, JSON.stringify({ email: email.trim().toLowerCase(), ...(place === '/' ? {} : { next: place }), at: now }));
  } catch {
    // A browser that keeps nothing: the person signs in and starts at Write.
  }
}

function read(storage: Store | null, now: number): { email: string; next: string | null } | null {
  if (!storage) return null;
  let value: unknown;
  try {
    value = JSON.parse(storage.getItem(SIGN_UP_PLACE_KEY) ?? 'null');
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { email, next, at } = value as { email?: unknown; next?: unknown; at?: unknown };
  if (typeof email !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return null;
  // Older than the link, or from a clock that has since moved back: not trusted.
  if (at > now || now - at > DAY) return null;
  const place = typeof next === 'string' ? nextPlace(next) : '/';
  return { email, next: place === '/' ? null : place };
}

/** The place kept for this email, or null. The caller forgets it once the sign-in is done. */
export function signUpPlaceFor(storage: Store | null, email: string, now: number): string | null {
  const kept = read(storage, now);
  return kept && sameEmail(kept.email, email) ? kept.next : null;
}

/** The email that made an account on this browser in the last day: the Sign in screen after the link starts with it. */
export function signUpEmail(storage: Store | null, now: number): string | null {
  return read(storage, now)?.email ?? null;
}

export function forgetSignUpPlace(storage: Store | null): void {
  try {
    storage?.removeItem(SIGN_UP_PLACE_KEY);
  } catch {
    // Nothing kept.
  }
}
