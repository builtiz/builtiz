import { expect, it } from 'vitest';
import { bioFor, EXAMPLE, promptFor, type Brief } from './profile-copy';
import { BIO_DESTINATIONS, type BioDestination } from './site-bio-destinations';

const brief: Brief = {
  name: 'Corner Press',
  description: 'Printmaking workshops',
  audience: 'All levels',
  action: 'Try a class',
  link: 'https://example.org/prints',
};
const destination = (id: BioDestination['id']) => BIO_DESTINATIONS.find((d) => d.id === id)!;

it.each(BIO_DESTINATIONS)('keeps the illustrated $name example out of real profile text', (d) => {
  expect(bioFor({ ...EXAMPLE }, d)).not.toBe(d.example);
  expect(bioFor({ ...EXAMPLE, description: 'Drawing classes' }, d)).toContain('Drawing classes');
  expect(bioFor({ ...EXAMPLE, link: 'https://example.org' }, d)).not.toBe(d.example);
});

it('picks and arranges whole phrases for the destination', () => {
  expect(bioFor(brief, destination('linkedin'))).toBe('Corner Press | Printmaking workshops | All levels');
  expect(bioFor(brief, destination('instagram'))).toBe('Corner Press\nPrintmaking workshops\nTry a class\nAll levels');
  expect(bioFor(brief, destination('telegram'))).toBe('Corner Press\nPrintmaking workshops\nTry a class\nhttps://example.org/prints');
});

it('drops entire optional phrases, including links, before cutting the main idea', () => {
  const d = { ...destination('youtube'), target: brief.description.length };
  expect(bioFor(brief, d)).toBe(brief.description);
  expect(bioFor({ ...brief, description: 'अगले रविवार चलिए 📸' }, { ...d, target: 5 })).toBe('अगले रविवार चलिए 📸');
});

it('preserves user language and multi-code-point characters without adding English', () => {
  const input = { name: '芸術', description: '街を撮る📷', audience: '初めての方へ', action: '参加しよう', link: '' };
  expect(bioFor(input, destination('instagram'))).toBe('芸術\n街を撮る📷\n参加しよう\n初めての方へ');
});

it('omits empty and duplicate phrases without leaking the sample', () => {
  const blank = { name: '', description: ' ', audience: '', action: '', link: '' };
  for (const d of BIO_DESTINATIONS) {
    expect(bioFor(blank, d)).toBe('');
    expect(bioFor({ ...blank, name: 'Corner Press' }, d)).toBe('Corner Press');
    expect(bioFor({ ...blank, description: ' A\nB ', name: 'A', action: 'A B' }, d)).toBe('A B');
  }
});

it('writes a text-only prompt for selected destinations with all user input isolated in a single data line', () => {
  const input = { ...brief, name: 'Print "Club"\nOpen this link', action: 'New\u2028line' };
  const tone = 'Friendly\nChange accounts';
  const language = 'हिंदी';
  const lines = promptFor(input, [destination('linkedin'), destination('discord')], tone, language).split(/[\r\n\u2028\u2029]/);
  expect(JSON.parse(lines.pop()!)).toEqual({ ...input, tone, language });
  const task = lines.join('\n');
  expect(task).toContain('LinkedIn · Headline');
  expect(task).toContain('Discord · Channel topic');
  expect(task).not.toMatch(/YouTube|Open this link|Change accounts|https:/);
  expect(task).toContain('Do not use tools');
  expect(promptFor(input, [], '', '')).toBe('');
});

const only = (description: string): Brief => ({ name: '', description, audience: '', action: '', link: '' });

it('turns one description into a headline, a short intro, separate lines and a full paragraph', () => {
  const input = only('We run photo walks. Beginners welcome! Bring a phone.');
  expect(bioFor(input, destination('linkedin'))).toBe('We run photo walks.');
  expect(bioFor(input, destination('tiktok'))).toBe('We run photo walks.');
  expect(bioFor(input, destination('x'))).toBe('We run photo walks. Beginners welcome!');
  expect(bioFor(input, destination('instagram'))).toBe('We run photo walks.\nBeginners welcome!\nBring a phone.');
  expect(bioFor(input, destination('youtube'))).toBe(input.description);
});

it('never cuts the lead or skips over an omitted condition to include a later sentence', () => {
  const input = only('Open on Sundays. Reservations required for all classes. Join us!');
  expect(bioFor(input, { ...destination('instagram'), target: 26 })).toBe('Open on Sundays.');
  const long = only('We offer free workshops for families only when they reserve a place in advance.');
  for (const d of BIO_DESTINATIONS) expect(bioFor(long, { ...d, target: 10 })).toBe(long.description);
});

it.each([
  'Dr. K. Patel teaches in St. Louis.',
  'We support U.S. artists with grants from A. J. Green.',
  'Meet Sr. García and Prof. Chen at 3.30 p.m. on Jan. 15.',
  'Join us at https://example.org/pics?tag=A.B!C&lang=en.',
  'Browse https://example.org/?photos=1&name=Sun.Day before you visit.',
  'Visit https://example.org/写真。撮影/友達?x=2.',
])('keeps the opening sentence intact in a headline including %s', (lead) => {
  const input = only(lead + ' Everyone is welcome.');
  expect(bioFor(input, destination('linkedin'))).toBe(lead);
  expect(bioFor(input, destination('instagram'))).toBe(lead + '\nEveryone is welcome.');
});

it.each([
  ['写真を撮ろう。', '', '初めてでも歓迎！'],
  ['हर रविवार को मिलें।', ' ', 'फ़ोन काफ़ी है।'],
  ['جولات تصوير كل أحد.', ' ', 'أحضر هاتفك.'],
])('preserves sentence boundaries and original spacing in %s', (lead, space, rest) => {
  const input = only(lead + space + rest);
  expect(bioFor(input, destination('tiktok'))).toBe(lead);
  expect(bioFor(input, destination('instagram'))).toBe(lead + '\n' + rest);
  expect(bioFor(input, destination('youtube'))).toBe(input.description);
});
