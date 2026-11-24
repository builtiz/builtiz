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
