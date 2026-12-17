import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { expect, it } from 'vitest';
import { BIO_DESTINATIONS } from './site-bio-destinations';

it('covers each network exactly once, independently of posting availability', () => {
  expect(BIO_DESTINATIONS.map(({ id }) => id).sort()).toEqual([...NETWORKS].sort());
});

it.each(BIO_DESTINATIONS)('$name gives manual paste directions and a short example', (destination) => {
  const { id, name, field, guide, href, target, voice, example } = destination;
  expect(name).toBe(RULES[id].name);
  expect(field.trim()).not.toBe('');
  expect(voice.trim()).not.toBe('');
  expect(guide).toMatch(/\bpaste\b/i);
  // Require an explicit review before linking visitors out to an account editor.
  expect(href).toBeUndefined();
  expect(Number.isInteger(target)).toBe(true);
  expect(example).toContain('Sunday Walks');
  expect([...example].length).toBeLessThanOrEqual(target);
});

it('writes distinct examples for each audience', () => {
  expect(new Set(BIO_DESTINATIONS.map(({ example }) => example)).size).toBe(BIO_DESTINATIONS.length);
});
