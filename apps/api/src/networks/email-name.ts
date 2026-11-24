/**
 * A name a network gave (the person's own name on LinkedIn), made safe to write in an email: no line breaks or
 * control characters, one space between words, at most 60 characters, and nothing that reads as an address.
 * Answers undefined when nothing safe is left, and the email says "your LinkedIn account" instead.
 */
export function nameForEmail(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const plain = name.replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim();
  if (plain === '' || /(:\/\/|www\.|\.[a-z]{2,}\b|@)/i.test(plain)) return undefined;
  return Array.from(plain).slice(0, 60).join('');
}
