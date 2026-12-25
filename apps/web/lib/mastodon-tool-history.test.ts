import { describe, expect, it } from 'vitest';
import {
  mastodonToolEntryKey,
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
      createKey: () => 'unused',
      replaceState: state => writes.push(state),
    })).toBe('navigation:native-entry');
    expect(writes).toEqual([]);
  });

  it('adds one opaque fallback while preserving router state and excluding drafts', () => {
    const writes: Record<string, unknown>[] = [];
    const key = mastodonToolEntryKey({
      state: { __NA: true, tree: ['route'] },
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
      createKey: () => 'unused',
      replaceState: state => moreWrites.push(state),
    })).toBe(key);
    expect(moreWrites).toEqual([]);
  });

  it('keeps rapid input and lookup work in memory when history writes are denied', () => {
    const key = mastodonToolEntryKey({
      state: {},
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
