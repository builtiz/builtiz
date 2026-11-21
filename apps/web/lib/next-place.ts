/**
 * Where to go after signing in: the place the person asked for, when it is a place in this app. Anything else
 * (another site, an address made to look like one) becomes the start, so a link cannot send a person elsewhere.
 */
export function nextPlace(asked: string | null | undefined): string {
  if (!asked || !asked.startsWith('/') || asked.startsWith('//') || asked.includes('\\') || asked.startsWith('/api/')) return '/';
  if (/^\/(sign-in|create-account|check-email|forgot-password|new-password|set-up)(\/|\?|$)/.test(asked)) return '/';
  return asked;
}
