/**
 * A name a network gave (the person's own name on LinkedIn), made safe to write in an email. Only letters (any
 * script), their marks, spaces, hyphens and apostrophes are kept as a name; anything else (a dot, an @, a digit,
 * a link, a line break) means the email says "your LinkedIn account" instead. At most 60 characters.
 */
export function nameForEmail(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const plain = name.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (plain === '' || !/^[\p{L}\p{M}' -]+$/u.test(plain)) return undefined;
  return Array.from(plain).slice(0, 60).join('');
}

/**
 * A name the person typed for a place (a Discord channel), made safe to write in an email, as `nameForEmail` does for
 * a network's name: letters and digits of any script, their marks, spaces, and # _ ' - are kept; anything else (a
 * dot, an @, a slash, a colon, a line break, so never a link) means the email says "your Discord channel" instead. At
 * most 60 characters, cut by character, never inside one.
 */
export function placeNameForEmail(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const plain = name.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (plain === '' || !/^[\p{L}\p{M}\p{N}#_' -]+$/u.test(plain)) return undefined;
  return Array.from(plain).slice(0, 60).join('');
}

/** True when the time falls in this year, in the zone: an email names the year only for another one (docs/ui-copy.md rule 9). */
export function sameYear(at: Date, zone: string, now = new Date()): boolean {
  const year = (d: Date) => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: zone }).format(d);
  return year(at) === year(now);
}
