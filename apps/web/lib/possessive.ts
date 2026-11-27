/**
 * A name that owns something, as `docs/ui-copy.md` writes it: "LinkedIn's settings", and a name that ends in s
 * takes only the apostrophe: "Threads' settings", never "Threads's".
 */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}
