import { DRAFT_TEXT_MAX, SOCIAL_NETWORKS, type DraftVersions, type SocialNetwork } from '@builtiz/contracts';

// Plain, readable text can cross tabs, domains and sign-in without a server-side token.
// Escape a delimiter at the start of a line so an author's post cannot introduce a new section.
const marker = '--- Builtiz · ';
const escapeLines = (text: string) => text.replace(/^(?=\\|--- Builtiz · )/gm, '\\');
const unescapeLines = (text: string) => text.replace(/^\\(?=\\|--- Builtiz · )/gm, '');
export function copyVersions(text: string, posts: readonly { network: string; text: string }[]): string {
  return [{ network: 'draft', text }, ...posts].map(part => marker + part.network + ' ---\n' + escapeLines(part.text)).join('\n\n');
}

export function readVersions(raw: string): { text: string; versions: DraftVersions } | null {
  if (raw.length > 2 * (SOCIAL_NETWORKS.length + 1) * (2 * DRAFT_TEXT_MAX + 80)) return null;
  const header = marker + 'draft ---\n';
  const value = raw.replace(/\r\n?/g, '\n');
  if (!value.startsWith(header)) return null;
  const [shared, ...parts] = value.slice(header.length).split('\n\n' + marker);
  if (!shared || !parts.length || parts.length > SOCIAL_NETWORKS.length) return null;
  const valid = (s: string) => !!s.trim() && !/\p{Surrogate}/u.test(s) && !s.includes('\u0000') && Array.from(s).length <= DRAFT_TEXT_MAX;
  const text = unescapeLines(shared);
  if (!valid(text)) return null;
  const versions: DraftVersions = {};
  for (const part of parts) {
    const offset = part.indexOf(' ---\n');
    if (offset < 1) return null;
    const key = part.slice(0, offset) as SocialNetwork;
    const body = unescapeLines(part.slice(offset + 5));
    if (!SOCIAL_NETWORKS.includes(key) || Object.hasOwn(versions, key) || !valid(body)) return null;
    versions[key] = body;
  }
  return { text, versions };
}
