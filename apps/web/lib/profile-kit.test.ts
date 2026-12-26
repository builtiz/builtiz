import { describe, expect, it } from 'vitest';
import { BLANK, MAX_FILE, currentBio, profileKitEntryKey, profileKitFromEntry, readKit, rememberProfileKit, saveKit, textFile, type Id, type Kit } from './profile-kit';
import { BIO_DESTINATIONS } from './site-bio-destinations';

const destination = (id: Id) => BIO_DESTINATIONS.find((d) => d.id === id)!;
const kit: Kit = {
  brief: { ...BLANK, name: 'Paseos', description: 'Salidas de fotografía', action: 'Trae tu móvil' },
  selected: ['instagram', 'bluesky', 'linkedin'],
  edits: { bluesky: '📸 Sundays\nBeginners welcome', instagram: '', discord: 'Keep for later' },
  tone: 'Friendly',
  language: 'Español',
};
const file = (changes: Record<string, unknown>) => JSON.stringify({ format: 'builtiz-profile-1', ...kit, ...changes });

describe('portable profile kits', () => {
  it('round-trips selections, preferences and edits, including a deliberately cleared bio', () => {
    const saved = saveKit(kit);
    expect(JSON.parse(saved)).toStrictEqual({ format: 'builtiz-profile-1', ...kit });
    const restored = readKit(saved)!;
    expect(restored).toStrictEqual(kit);
    restored.brief.description = 'Clases de dibujo';
    expect(currentBio(restored, destination('linkedin'))).toContain('Clases de dibujo');
    expect(currentBio(restored, destination('bluesky'))).toBe(kit.edits.bluesky);
    expect(currentBio(restored, destination('instagram'))).toBe('');
    expect(currentBio(restored, destination('discord'))).toBe('Keep for later');
    delete restored.edits.instagram;
    expect(currentBio(restored, destination('instagram'))).toContain('Clases de dibujo');
  });

  it('exports only selected text in directory order, including an empty field and the exact edited lines', () => {
    expect(textFile(kit)).toBe([
      'Bluesky · Bio\n📸 Sundays\nBeginners welcome',
      'LinkedIn · Headline\nPaseos | Salidas de fotografía',
      'Instagram · Bio\n',
    ].join('\n\n'));
  });

  it('accepts all destinations and blank values', () => {
    const empty = { brief: BLANK, selected: BIO_DESTINATIONS.map(d => d.id), edits: {}, tone: '', language: '' };
    expect(readKit(saveKit(empty))).toStrictEqual(empty);
    expect(textFile({ ...kit, selected: [] })).toBe('');
  });

  it('keeps pasted input as text and drops unrecognized fields from the next save', () => {
    const literal = '<em>My bio</em> & "quotes"';
    const brief = { ...kit.brief, link: 'https://example.org/walks' };
    const edits = { instagram: literal };
    const restored = readKit(file({
      brief: { ...brief, phone: 'not a known field', ['__proto__']: { name: 'other' } },
      edits, href: 'https://example.org/other', image: 'not part of a kit', ['__proto__']: { selected: [] },
    }));
    const expected = { ...kit, brief, edits };
    expect(restored).toStrictEqual(expected);
    expect(JSON.parse(saveKit(restored!))).toStrictEqual({ format: 'builtiz-profile-1', ...expected });
    expect(textFile(restored!)).toContain(literal);
  });

  it('rejects malformed JSON, unrelated documents, missing data and unsupported versions', () => {
    for (const raw of ['', '{', 'null', 'true', '[]', '{}', JSON.stringify(kit), file({ format: 'builtiz-profile-2' })]) {
      expect(readKit(raw)).toBeNull();
    }
    for (const key of Object.keys(kit)) expect(readKit(file({ [key]: undefined })), key).toBeNull();
  });

  it('rejects empty, duplicate and unknown selections and invalid edit keys', () => {
    for (const selected of [null, 'bluesky', [], ['bluesky', 'bluesky'], ['bluesky', 1], ['Bluesky'], ['unknown']]) {
      expect(readKit(file({ selected }))).toBeNull();
    }
    for (const key of ['unknown', 'constructor', '__proto__', 'toString']) {
      expect(readKit(file({ edits: { [key]: 'not a destination' } }))).toBeNull();
    }
  });

  it('requires plain objects and strings without coercing imported values', () => {
    for (const changes of [
      { brief: [] }, { brief: null }, { brief: { ...BLANK, action: undefined } }, { brief: { ...BLANK, link: 5 } },
      { edits: [] }, { edits: null }, { edits: { instagram: false } }, { tone: {} }, { language: ['English'] },
    ]) expect(readKit(file(changes))).toBeNull();
  });

  it('accepts each text limit exactly and rejects a single extra character', () => {
    const brief = { name: 'a'.repeat(200), description: 'b'.repeat(600), audience: 'c'.repeat(200), action: 'd'.repeat(200), link: 'e'.repeat(200) };
    const full = { ...kit, brief, edits: { discord: 'a'.repeat(2500) }, tone: 't'.repeat(80), language: 'l'.repeat(80) };
    expect(readKit(saveKit(full))).toStrictEqual(full);
    for (const [key, text] of Object.entries(brief)) {
      expect(readKit(file({ brief: { ...brief, [key]: text + 'x' } })), key).toBeNull();
    }
    expect(readKit(file({ edits: { discord: full.edits.discord + 'x' } }))).toBeNull();
    expect(readKit(file({ tone: full.tone + 'x' }))).toBeNull();
    expect(readKit(file({ language: full.language + 'x' }))).toBeNull();
  });

  it('limits the whole input even if the extra bytes are valid JSON whitespace', () => {
    const padded = file({ brief: BLANK, edits: {}, language: '' }).padEnd(MAX_FILE);
    expect(readKit(padded)).not.toBeNull();
    expect(readKit(padded + ' ')).toBeNull();
  });
});



describe('Profile Kit browser entries', () => {
  it('uses the Navigation API key without writing browser history', () => {
    const writes: unknown[] = [];
    const key = profileKitEntryKey({
      state: { __NA: true },
      navigationKey: 'native-entry',
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    });
    expect(key).toBe('navigation:native-entry');
    expect(writes).toEqual([]);
  });

  it('scrubs a legacy raw payload before using a Navigation API key', () => {
    const writes: Record<string, unknown>[] = [];
    const key = profileKitEntryKey({
      state: {
        __NA: true,
        tree: ['site'],
        builtizProfileKitEntry: 'profile:legacy',
        builtizProfileKit: { brief: { description: 'legacy raw draft' } },
      },
      navigationKey: 'native-entry-with-legacy',
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    });
    expect(key).toBe('navigation:native-entry-with-legacy');
    expect(writes).toEqual([{ __NA: true, tree: ['site'], builtizProfileKitEntry: 'profile:legacy' }]);
    expect(JSON.stringify(writes)).not.toContain('legacy raw draft');
  });

  it('continues with a Navigation API key when the legacy scrub is denied', () => {
    const key = profileKitEntryKey({
      state: { __NA: true, builtizProfileKit: { brief: { description: 'legacy raw draft' } } },
      navigationKey: 'native-entry-denied',
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'unused',
      replaceState: () => { throw new DOMException('Denied', 'SecurityError'); },
    });
    expect(key).toBe('navigation:native-entry-denied');
  });

  it('writes one opaque fallback, preserves router state and keeps all text out of history', () => {
    const writes: Record<string, unknown>[] = [];
    const first = profileKitEntryKey({
      state: { __NA: true, tree: ['site'], builtizProfileKit: { brief: { description: 'legacy raw draft' } } },
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'entry-one',
      replaceState: state => writes.push(state),
    });
    expect(first).toBe('profile:entry-one');
    expect(writes).toEqual([{ __NA: true, tree: ['site'], builtizProfileKitEntry: first }]);
    expect(JSON.stringify(writes)).not.toContain(kit.brief.description);
    expect(JSON.stringify(writes)).not.toContain('legacy raw draft');
    expect(JSON.stringify(writes)).not.toContain(kit.edits.bluesky!);

    const secondWrites: unknown[] = [];
    expect(profileKitEntryKey({
      state: writes[0],
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'unused',
      replaceState: state => secondWrites.push(state),
    })).toBe(first);
    expect(secondWrites).toEqual([]);
  });

  it('scrubs a legacy raw payload even when an opaque fallback already exists', () => {
    const writes: Record<string, unknown>[] = [];
    const key = profileKitEntryKey({
      state: {
        __NA: true,
        builtizProfileKitEntry: 'profile:existing',
        builtizProfileKit: { brief: { description: 'legacy raw draft' } },
      },
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    });
    expect(key).toBe('profile:existing');
    expect(writes).toEqual([{ __NA: true, builtizProfileKitEntry: key }]);
    expect(JSON.stringify(writes)).not.toContain('legacy raw draft');
  });

  it('rotates the opaque fallback when an anchor creates another entry', () => {
    const firstWrites: Record<string, unknown>[] = [];
    const first = profileKitEntryKey({
      state: { __NA: true },
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'first',
      replaceState: state => firstWrites.push(state),
    });
    const secondWrites: Record<string, unknown>[] = [];
    const second = profileKitEntryKey({
      state: firstWrites[0],
      currentKey: first,
      url: 'https://builtiz.test/tools/social-media-bio-generator#versions',
      createKey: () => 'second',
      replaceState: state => secondWrites.push(state),
    });
    expect(second).toBe('profile:second');
    expect(secondWrites[0]).toMatchObject({ __NA: true, builtizProfileKitEntry: second });
  });

  it('keeps editing and restoration in memory when history writes are denied', () => {
    const key = profileKitEntryKey({
      state: { __NA: true },
      url: 'https://builtiz.test/tools/social-media-bio-generator',
      createKey: () => 'denied',
      replaceState: () => { throw new DOMException('Denied', 'SecurityError'); },
    });
    rememberProfileKit(key, kit, 'bluesky');
    expect(profileKitFromEntry(key)).toStrictEqual({ kit, active: 'bluesky' });
  });

  it('keeps entries separate, validates the active bio and bounds tab memory', () => {
    rememberProfileKit('entry:old', kit, 'bluesky');
    expect(profileKitFromEntry('entry:fresh')).toBeNull();
    for (let index = 0; index < 16; index++) rememberProfileKit(`entry:${index}`, kit, 'linkedin');
    expect(profileKitFromEntry('entry:old')).toBeNull();
    expect(profileKitFromEntry('entry:15')).toStrictEqual({ kit, active: 'linkedin' });

    rememberProfileKit('entry:inactive', kit, 'mastodon');
    expect(profileKitFromEntry('entry:inactive')).toBeNull();
  });
});
