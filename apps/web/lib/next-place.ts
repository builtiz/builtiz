/**
 * Where to go after signing in: the place the person asked for, when it is a place in this app. Anything else
 * (another site, an address made to look like one) becomes the start, so a link cannot send a person elsewhere.
 *
 * The address is read the way a browser reads it before it is judged: a browser drops tabs and line breaks from
 * an address and treats a backslash as a slash, so an address judged as written could pass and still lead away.
 */
const HERE = 'https://builtiz.invalid';
const SIGN_IN_SCREENS = /^\/(sign-in|create-account|check-email|forgot-password|new-password|set-up)(\/|$)/;

export function nextPlace(asked: string | null | undefined): string {
  if (!asked) return '/';
  let read: URL;
  try {
    read = new URL(asked, HERE);
  } catch {
    return '/';
  }
  // Still this app after the browser's own reading, and written as a plain path to begin with.
  if (read.origin !== HERE || !/^\/[^/\\]/.test(asked.trim()) && asked.trim() !== '/') return '/';
  if (/[\u0000-\u001f\\]/.test(asked)) return '/';
  if (read.pathname.startsWith('/api/') || read.pathname === '/api' || SIGN_IN_SCREENS.test(read.pathname)) return '/';
  return `${read.pathname}${read.search}`;
}
