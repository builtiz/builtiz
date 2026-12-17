import { machinePath } from '@builtiz/contracts';
/**
 * Where to go after signing in: the place the person asked for, when it is a place in this app. Anything else
 * (another site, an address made to look like one) becomes the start, so a link cannot send a person elsewhere.
 *
 * The address is read the way a browser reads it, and then the address that would be RETURNED is judged, not
 * the one that was typed. A browser drops tabs and line breaks, treats a backslash as a slash, and resolves
 * dots: `/x/..//evil.example` reads as `//evil.example`, which is another site.
 */
const HERE = 'https://builtiz.invalid';
/** The sign-in screens: never a place to land after signing in. Machine addresses are `machinePath` (packages/contracts). */
const SIGN_IN_SCREENS = /^\/(sign-in|create-account|check-email|choose-password|forgot-password|new-password|set-up)(\/|$)/;

export function nextPlace(asked: string | null | undefined): string {
  if (!asked || !asked.startsWith('/')) return '/';
  // eslint-disable-next-line no-control-regex -- reject control characters that disguise a redirect target
  if (/[\u0000-\u0020\\]/.test(asked) || /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(asked.split(/[?#]/)[0] ?? '')) return '/';
  let read: URL;
  try {
    read = new URL(asked, HERE);
  } catch {
    return '/';
  }
  const place = `${read.pathname}${read.search}`;
  if (read.origin !== HERE || !/^\/(?!\/)/.test(place) || place.includes('\\')) return '/';
  // Judged as a server may read it: letters written as %xx, and in any case. A path that cannot be read is refused.
  let path: string;
  try {
    path = decodeURIComponent(read.pathname).toLowerCase();
  } catch {
    return '/';
  }
  if (machinePath(read.pathname) || SIGN_IN_SCREENS.test(path)) return '/';
  return place;
}
