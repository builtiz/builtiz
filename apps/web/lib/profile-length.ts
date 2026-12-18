import type { BioDestination } from './site-bio-destinations';

type Id = BioDestination['id'];
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

// For the exact field in each guide, not a post, handle or display name. These numbers
// guide writing. The user's own editor decides whether the text fits.
export const profileLimits = { x: 160, bluesky: 256, instagram: 150, linkedin: 220, telegram: 255, youtube: 1000 } as const;
const blueskyBytes = 2560;

function countFor(id: Id, text: string): number {
  if (id === 'bluesky' && graphemes) return Array.from(graphemes.segment(text)).length;
  return Array.from(text).length;
}

export function fitsSuggestion(d: BioDestination, text: string): boolean {
  if (countFor(d.id, text) > d.target) return false;
  if (d.id === 'telegram' && text.length > profileLimits.telegram) return false;
  return d.id !== 'bluesky' || new TextEncoder().encode(text).length <= blueskyBytes;
}

export function lengthNote(id: Id, text: string): string {
  const count = countFor(id, text);
  const label = `${count} character${count === 1 ? '' : 's'}`;
  switch (id) {
    case 'threads':
    case 'tiktok':
      return `${label} · Check the limit in your profile editor.`;
    case 'discord':
      if (count > 1024) return `${label} · This looks over the 1,024-character limit for text and announcement topics.`;
      return `${label} · Up to 1,024 for text and announcement topics.`;
    case 'mastodon':
      return `${label} · Check the limit where you joined Mastodon. Links and @names may count differently.`;
    case 'telegram':
      if (text.length > profileLimits.telegram && count <= profileLimits.telegram) {
        return `${label} · Android counts ${text.length}. Check the 255-character limit in Telegram.`;
      }
      break;
    case 'bluesky': {
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > blueskyBytes) return `${label} · ${bytes} bytes, over Bluesky’s 2,560-byte limit.`;
      if (!graphemes) return `${label} · Check emoji and accents in Bluesky’s profile editor.`;
      break;
    }
  }
  const max = profileLimits[id];
  return `${count} / ${max} characters${count > max ? ' · This looks over the limit.' : ''}`;
}

export function lengthGuide(id: Id): string {
  switch (id) {
    case 'threads':
    case 'tiktok': return 'Lead with the main idea. The account editor sets the limit.';
    case 'instagram': return 'Keep the bio within 150 characters. Put the website in Links.';
    case 'mastodon': return 'Use the Mastodon bio limit if supplied. Keep website links in separate profile fields.';
    case 'discord': return 'Write a short text or announcement topic, up to 1,024 characters.';
    case 'bluesky': return 'Stay within 256 characters and 2,560 UTF-8 bytes. Keep profile links separate.';
    default: return `Use up to ${profileLimits[id]} characters.`;
  }
}
