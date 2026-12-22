import { describe, expect, it } from 'vitest';
import { bioFor, promptFor } from './profile-copy';
import { fitsSuggestion, lengthNote } from './profile-length';
import { BIO_DESTINATIONS, type BioDestination } from './site-bio-destinations';

const forId = (id: BioDestination['id']) => BIO_DESTINATIONS.find(d => d.id === id)!;

describe('profile writing and field limits', () => {
  it.each([['x', 160], ['instagram', 150], ['linkedin', 220], ['telegram', 255], ['youtube', 1000]] as const)('shows the %s field limit, not the former writing target', (id, n) => {
    expect(lengthNote(id, 'a'.repeat(n))).toContain(String(n));
    expect(lengthNote(id, 'a'.repeat(n))).not.toContain('over');
    expect(lengthNote(id, 'a'.repeat(n+1))).toContain('over');
  });
  it('counts a composed emoji once on Bluesky and checks its UTF-8 size separately', () => {
    expect(lengthNote('bluesky', '👩🏽‍💻')).toContain('1 / 256');
    expect(lengthNote('bluesky', '👩🏽‍💻'.repeat(200))).toContain('bytes');
    expect(lengthNote('bluesky', 'a'.repeat(257))).toContain('over');
  });
  it('accepts Bluesky text at 2,560 UTF-8 bytes and rejects one byte more', () => {
    const atLimit = `${'👩🏽‍💻'.repeat(169)}Café news 日本 today!`;
    const overLimit = `${atLimit}?`;

    expect(new TextEncoder().encode(atLimit)).toHaveLength(2560);
    expect(new TextEncoder().encode(overLimit)).toHaveLength(2561);
    expect(fitsSuggestion(forId('bluesky'), atLimit)).toBe(true);
    expect(fitsSuggestion(forId('bluesky'), overLimit)).toBe(false);
    expect(lengthNote('bluesky', atLimit)).not.toContain('over');
    expect(lengthNote('bluesky', overLimit)).toContain('over');
  });
  it('does not give the same hard limit to different servers, channel kinds or unconfirmed accounts', () => {
    expect(lengthNote('mastodon', 'a'.repeat(501))).toContain('where you joined Mastodon');
    expect(lengthNote('discord', 'About')).toContain('text');
    for (const id of ['threads','tiktok'] as const) expect(lengthNote(id, 'a'.repeat(180))).toMatch(/profile editor/);
  });
  it('warns only above 1,024 characters for Discord text and announcement topics', () => {
    expect(lengthNote('discord', 'a'.repeat(1024))).toBe('1024 characters · Up to 1,024 for text and announcement topics.');
    expect(lengthNote('discord', 'a'.repeat(1025))).toBe('1025 characters · This looks over the 1,024-character limit for text and announcement topics.');
  });
  it('warns about Android counting both parts of a surrogate pair', () => {
    expect(lengthNote('telegram', '📆'.repeat(129))).toContain('Android');
  });
  it('keeps meaningful text past the previous editorial targets', () => {
    for (const [id, n] of [['x',135],['bluesky',170],['mastodon',250],['instagram',125],['youtube',450]] as const) {
      const brief = { name: 'Builtiz', description: 'A'.repeat(n) + '. More.', audience: '', link:'', action:'' };
      expect(bioFor(brief,forId(id)).replaceAll('\n',' ')).toContain('More.');
    }
  });
  it('leaves an uncertain field open instead of claiming a platform maximum', () => {
    const brief = { name: 'Kit', description: 'Hello', audience: '', link:'', action:'' };
    const text = promptFor(brief,[forId('tiktok'),forId('threads')],'','');
    expect(text).not.toMatch(/70 characters|115 characters/);
  });
});

it('leaves out an optional phrase when it would exceed the Android channel editor', () => {
  const brief = { name: '', description: 'A'.repeat(252) + '📷', audience: '', action: 'B', link: '' };
  expect(bioFor(brief,forId('telegram'))).toBe(brief.description);
});

it('separates an optional Mastodon link without dropping links the author included in the description', () => {
  const brief = { name: '', description: 'Read https://example.org/article', audience: '', action:'', link:'https://example.org' };
  expect(bioFor(brief,forId('mastodon'))).toBe(brief.description);
});

it('does not repeat a name already in the description', () => {
  const brief = { name: 'Builtiz', description: 'Builtiz schedules your posts.', audience:'', action:'', link:'' };
  expect(bioFor(brief,forId('bluesky'))).toBe(brief.description);
});

it('keeps a complete third sentence that fits on Bluesky', () => {
  const brief = { name: '', description: 'Write once. Schedule across networks. You approve every post.', audience:'', action:'', link:'' };
  expect(bioFor(brief,forId('bluesky'))).toBe(brief.description);
});
