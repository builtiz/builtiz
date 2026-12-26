import { describe, expect, it } from 'vitest';
import {
  mastodonToolEntryKey,
  mastodonToolEntryUrl,
  mastodonToolFromEntry,
  mastodonToolOpening,
  rememberMastodonTool,
  type MastodonToolHistory,
} from './mastodon-tool-history';

const limit = { server: 'mastodon.example', maxCharacters: 503, stated: true };
const value: MastodonToolHistory = {
  server: 'mastodon.example',
  post: 'آخر حرف يهم',
  blueskyPost: 'A separate Bluesky version',
  comparing: true,
  shown: { limit, own: true },
  lastRead: limit,
};

describe('Mastodon tool browser entries', () => {
  it('prefers the Navigation API key and writes no browser history', () => {
    const writes: unknown[] = [];
    expect(mastodonToolEntryKey({
      state: { __NA: true },
      navigationKey: 'native-entry',
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    })).toBe('navigation:native-entry');
    expect(writes).toEqual([]);
  });

  it('scrubs a legacy raw payload before using a Navigation API key', () => {
    const writes: Record<string, unknown>[] = [];
    expect(mastodonToolEntryKey({
      state: { __NA: true, tree: ['route'], builtizMastodonTool: value },
      navigationKey: 'native-entry-with-legacy',
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    })).toBe('navigation:native-entry-with-legacy');
    expect(writes).toEqual([{ __NA: true, tree: ['route'] }]);
    expect(JSON.stringify(writes)).not.toContain(value.post);
  });

  it('continues with a Navigation API key when a legacy scrub is denied', () => {
    expect(mastodonToolEntryKey({
      state: { __NA: true, builtizMastodonTool: value },
      navigationKey: 'native-entry-denied',
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'unused',
      replaceState: () => { throw new DOMException('Denied', 'SecurityError'); },
    })).toBe('navigation:native-entry-denied');
  });

  it('adds one opaque fallback while preserving router state and excluding drafts', () => {
    const writes: Record<string, unknown>[] = [];
    const key = mastodonToolEntryKey({
      state: { __NA: true, tree: ['route'], builtizMastodonTool: value },
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'entry-one',
      replaceState: state => writes.push(state),
    });
    expect(writes).toEqual([{ __NA: true, tree: ['route'], builtizMastodonToolEntry: key }]);
    expect(JSON.stringify(writes)).not.toContain(value.server);
    expect(JSON.stringify(writes)).not.toContain(value.post);
    expect(JSON.stringify(writes)).not.toContain(value.blueskyPost!);

    const moreWrites: unknown[] = [];
    expect(mastodonToolEntryKey({
      state: writes[0],
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'unused',
      replaceState: state => moreWrites.push(state),
    })).toBe(key);
    expect(moreWrites).toEqual([]);
  });

  it('scrubs a legacy raw payload when reusing an opaque fallback', () => {
    const writes: Record<string, unknown>[] = [];
    const key = mastodonToolEntryKey({
      state: { __NA: true, builtizMastodonToolEntry: 'mastodon:existing', builtizMastodonTool: value },
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    });
    expect(key).toBe('mastodon:existing');
    expect(writes).toEqual([{ __NA: true, builtizMastodonToolEntry: key }]);
    expect(JSON.stringify(writes)).not.toContain(value.post);
  });

  it('rotates a fallback for a new same-document entry but keeps guarded address changes on one entry', () => {
    const firstWrites: Record<string, unknown>[] = [];
    const first = mastodonToolEntryKey({
      state: { __NA: true },
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'first',
      replaceState: state => firstWrites.push(state),
    });
    mastodonToolEntryUrl(first, 'https://builtiz.test/tools/mastodon-character-limit#server=one.example');
    expect(mastodonToolEntryKey({
      state: firstWrites[0],
      currentKey: first,
      url: 'https://builtiz.test/tools/mastodon-character-limit#server=one.example',
      createKey: () => 'unused',
      replaceState: () => { throw new Error('must not write'); },
    })).toBe(first);

    const secondWrites: Record<string, unknown>[] = [];
    const second = mastodonToolEntryKey({
      state: firstWrites[0],
      currentKey: first,
      url: 'https://builtiz.test/tools/mastodon-character-limit#server=two.example',
      createKey: () => 'second',
      replaceState: state => secondWrites.push(state),
    });
    expect(second).toBe('mastodon:second');
    expect(secondWrites[0]).toMatchObject({ __NA: true, builtizMastodonToolEntry: second });
  });

  it('keeps rapid input and lookup work in memory when history writes are denied', () => {
    const key = mastodonToolEntryKey({
      state: {},
      url: 'https://builtiz.test/tools/mastodon-character-limit',
      createKey: () => 'denied',
      replaceState: () => { throw new DOMException('Denied', 'SecurityError'); },
    });
    rememberMastodonTool(key, { ...value, post: 'first' });
    rememberMastodonTool(key, { ...value, post: 'second' });
    rememberMastodonTool(key, value);
    expect(mastodonToolFromEntry(key)).toStrictEqual(value);
  });

  it('keeps entries separate and bounds per-tab memory', () => {
    rememberMastodonTool('entry:old', value);
    expect(mastodonToolFromEntry('entry:fresh')).toBeNull();
    for (let index = 0; index < 16; index++) {
      rememberMastodonTool(`entry:${index}`, { ...value, server: `masto${index}.example` });
    }
    expect(mastodonToolFromEntry('entry:old')).toBeNull();
    expect(mastodonToolFromEntry('entry:15')?.server).toBe('masto15.example');
  });

  it('keeps pre-hydration input and restores only untouched server-rendered fields', () => {
    const typed = mastodonToolOpening(
      value,
      { server: 'typed.example', post: 'typed before hydration' },
      { server: 'mastodon.social', post: '' },
    );
    expect(typed.value).toMatchObject({ server: 'typed.example', post: 'typed before hydration' });
    expect(typed).toMatchObject({ restoreServer: false, restorePost: false });

    const untouched = mastodonToolOpening(
      value,
      { server: 'mastodon.social', post: '' },
      { server: 'mastodon.social', post: '' },
    );
    expect(untouched.value).toStrictEqual(value);
    expect(untouched).toMatchObject({ restoreServer: true, restorePost: true });
  });

  it('rejects invalid snapshots without coercion', () => {
    const key = 'entry:invalid';
    rememberMastodonTool(key, { ...value, comparing: 'yes' } as unknown as MastodonToolHistory);
    expect(mastodonToolFromEntry(key)).toBeNull();
  });
});

describe('restoring lookup outcomes', () => {
  it('keeps interrupted and refused lookups separate from their last completed count', () => {
    const key = 'entry:lookup-outcome';
    const pending: MastodonToolHistory = {
      ...value, shown: null, lookup: { kind: 'pending', sharedServer: 'other.example' },
    };
    rememberMastodonTool(key, pending);
    expect(mastodonToolFromEntry(key)).toStrictEqual(pending);
    const refused: MastodonToolHistory = {
      ...pending, lookup: { kind: 'refused', sentence: 'Try again in 1 minute.' },
    };
    rememberMastodonTool(key, refused);
    expect(mastodonToolFromEntry(key)).toStrictEqual(refused);
    rememberMastodonTool(key, { ...refused, lookup: undefined });
    expect(mastodonToolFromEntry(key)).toStrictEqual({ ...value, shown: null });
  });
});
