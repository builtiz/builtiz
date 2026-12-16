import { SIGN_UP_PLACE_KEY } from './browser-keys';
import { nextPlace } from './next-place';

export { SIGN_UP_PLACE_KEY };

/**
 * Where a new person was going when they made an account: an AI assistant's Allow screen, most often. Plain code with
 * tests (sign-up-place.test.ts).
 *
 * The place rides in the sign-in screens' addresses (`?next=`) from Sign in to Create account, Check email and back.
 * The emailed link never carries it: the API alone says where an emailed link leads, so a stranger cannot make
 * Builtiz email a link that ends on their own Allow request (apps/api/src/sign-in/sign-up-by-link.ts). That link
 * opens in a new tab, so this browser keeps the place under one key for the email that asked for the link, for as
 * long as the link works (1 day). It is read only on the screen the link opens (`/choose-password`), once the account
 * of that email is signed in there; any other sign-in or a sign-out forgets it, used or not, and a record too old or
 * broken is removed when read. Every place, kept or read, goes through `nextPlace`: only a place in this app.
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

/** Kept when Create account sends its link: the email, and the place when there is one. */
export function keepSignUpPlace(storage: Store | null, email: string, next: string | null | undefined, now: number, first = now): void {
  // Each keep replaces the record whole: a place is never carried over from an earlier one, which may have been left
  // on a shared browser by someone else.
  const place = nextPlace(next);
  try {
    storage?.setItem(SIGN_UP_PLACE_KEY, JSON.stringify({ email: email.trim().toLowerCase(), ...(place === '/' ? {} : { next: place }), at: now, first }));
  } catch {
    // A browser that keeps nothing: the person signs in and starts at Write.
  }
}

/**
 * The link was sent again: the record kept for that email gets a new day, as the new link has. Only a
 * record this browser already holds for that email, with its own place: a resend never brings a place of its own.
 * The email stays in this browser at most 4 days in all: renewed for up to 3 days, each renewal good for 1.
 */
export function renewSignUpPlace(storage: Store | null, email: string, now: number): void {
  const kept = read(storage, now);
  // At most 3 days from the first keep: Resend answers the same whether or not an email went, so it is no proof.
  if (kept && sameEmail(kept.email, email) && now - kept.first <= RENEW_DAYS * DAY) keepSignUpPlace(storage, kept.email, kept.next, now, kept.first);
}

const RENEW_DAYS = 3;

function read(storage: Store | null, now: number): { email: string; next: string | null; first: number } | null {
  if (!storage) return null;
  let value: unknown;
  let raw: string | null;
  try {
    raw = storage.getItem(SIGN_UP_PLACE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  // A record not trusted is removed, so an email does not stay in the browser past the link's life.
  const untrusted = () => {
    forgetSignUpPlace(storage);
    return null;
  };
  try {
    value = JSON.parse(raw);
  } catch {
    return untrusted();
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return untrusted();
  const { email, next, at, first: firstAt } = value as { email?: unknown; next?: unknown; at?: unknown; first?: unknown };
  if (typeof email !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return untrusted();
  const first = typeof firstAt === 'number' && Number.isFinite(firstAt) && firstAt <= at ? firstAt : at;
  // Older than the link, or from a clock that has since moved back: not trusted.
  if (at > now || now - at > DAY) return untrusted();
  const place = typeof next === 'string' ? nextPlace(next) : '/';
  return { email, next: place === '/' ? null : place, first };
}

/** The place kept for this email, or null. The caller forgets it once the sign-in is done. */
export function signUpPlaceFor(storage: Store | null, email: string, now: number): string | null {
  const kept = read(storage, now);
  return kept && sameEmail(kept.email, email) ? kept.next : null;
}

/** The email that asked for a link on this browser in the last day. Reading it removes a record past its day. */
export function signUpEmail(storage: Store | null, now: number): string | null {
  return read(storage, now)?.email ?? null;
}

/**
 * Where a person goes once signed in, and the record forgotten whoever it was. A place in the address always wins. The
 * kept place is used only on the screen the emailed link opens (`fromLink`), for the email signed in there, so a
 * record left on a shared browser never redirects a Sign in typed afresh.
 */
export function placeAfterSignIn(storage: Store | null, email: string, next: string, from: { fromLink: boolean }, now: number): string {
  const kept = next === '/' && from.fromLink && email.trim() !== '' ? signUpPlaceFor(storage, email, now) : null;
  forgetSignUpPlace(storage);
  return kept ?? next;
}

/**
 * Where a network sign-in comes back to. From the screen the email link opens, with no place in the address, it comes
 * back to that screen: the network tells who signed in only then, and the screen uses the kept place only for that
 * email (`placeAfterSignIn`). Never the kept place itself, which would go out before anyone knows who signs in.
 */
export function networkComeBack(next: string, fromLink: boolean): string {
  return next === '/' && fromLink ? CHOOSE_PASSWORD : next;
}

/** The screen the emailed link opens. */
export const CHOOSE_PASSWORD = '/choose-password';

export function forgetSignUpPlace(storage: Store | null): void {
  try {
    storage?.removeItem(SIGN_UP_PLACE_KEY);
  } catch {
    // Nothing kept.
  }
}
