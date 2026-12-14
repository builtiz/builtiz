import { describe, expect, it, vi } from 'vitest';
import type { NameSuggestionGroup } from '@builtiz/contracts';
import { matchTags, nameQueryAt, namesFoundWords, nameSearcher, NAME_GAP_MS, NAME_WAIT_MS, tagQueryAt } from './suggestions';

describe('when a list of people opens', () => {
  it('after an @ that starts a word and two letters', () => {
    expect(nameQueryAt('thanks @jo')).toEqual({ query: 'jo', replaces: '@jo' });
    expect(nameQueryAt('@jo.bsky')).toEqual({ query: 'jo.bsky', replaces: '@jo.bsky' });
    expect(nameQueryAt('(@jo')).toEqual({ query: 'jo', replaces: '@jo' });
    expect(nameQueryAt('thanks @j')).toBeNull();
    expect(nameQueryAt('thanks @jo ')).toBeNull();
  });

  it('never inside an email address', () => {
    expect(nameQueryAt('mail jo@example')).toBeNull();
    expect(nameQueryAt('name@ex')).toBeNull();
  });
});

describe('tags', () => {
  it('open after # and one letter at the start of a word', () => {
    expect(tagQueryAt('ship #b')).toEqual({ query: 'b', replaces: '#b' });
    expect(tagQueryAt('#buildinpublic')).toEqual({ query: 'buildinpublic', replaces: '#buildinpublic' });
    expect(tagQueryAt('issue#2')).toBeNull();
    expect(tagQueryAt('ship #')).toBeNull();
  });

  it('are the person\'s own, most used first, starting with the letters, at most five', () => {
    const tags = [
      { tag: 'buildinpublic', count: 9 },
      { tag: 'Bluesky', count: 4 },
      { tag: 'rust', count: 3 },
      { tag: 'b1', count: 2 },
      { tag: 'b2', count: 2 },
      { tag: 'b3', count: 1 },
      { tag: 'b4', count: 1 },
    ];
    expect(matchTags(tags, 'b').map((one) => one.tag)).toEqual(['buildinpublic', 'Bluesky', 'b1', 'b2', 'b3']);
    expect(matchTags(tags, 'BLUE').map((one) => one.tag)).toEqual(['Bluesky']);
    // The tag typed in full is not offered again.
    expect(matchTags(tags, 'rust')).toEqual([]);
  });
});

describe('searching for people as you type', () => {
  const group = (handle: string): NameSuggestionGroup[] => [{ socialAccountId: 'a', network: 'bluesky', people: [{ name: handle, handle }] }];

  function setup(search = vi.fn(async (query: string) => group(query))) {
    vi.useFakeTimers();
    const answers: Array<[string, NameSuggestionGroup[] | null]> = [];
    const searcher = nameSearcher(
      { search, now: () => Date.now(), setTimer: (run, ms) => setTimeout(run, ms), clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
      (query, groups) => answers.push([query, groups]),
    );
    return { searcher, search, answers };
  }

  it('asks 300 ms after the last key, once, for the newest letters', async () => {
    const { searcher, search, answers } = setup();
    searcher.ask('jo', ['a']);
    await vi.advanceTimersByTimeAsync(100);
    searcher.ask('jon', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS - 1);
    expect(search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('jon', ['a']);
    expect(answers).toEqual([['jon', group('jon')]]);
    vi.useRealTimers();
  });

  it('never sends two searches within a second', async () => {
    const { searcher, search } = setup();
    searcher.ask('jo', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    searcher.ask('jon', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    expect(search).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(NAME_GAP_MS - NAME_WAIT_MS);
    expect(search).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('drops an answer for letters no longer typed, and answers letters asked before from what it kept', async () => {
    let release: (value: NameSuggestionGroup[]) => void = () => {};
    const slow = vi.fn(() => new Promise<NameSuggestionGroup[]>((resolve) => (release = resolve)));
    const { searcher, answers } = setup(slow);
    searcher.ask('jo', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    searcher.ask(null, ['a']);
    release(group('jo'));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual([]);
    searcher.ask('jo', ['a']);
    expect(answers).toEqual([['jo', group('jo')]]);
    expect(slow).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('a failed search answers nothing, and the list stays closed', async () => {
    const { searcher, answers } = setup(vi.fn(async () => Promise.reject(new Error('down'))));
    searcher.ask('jo', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    expect(answers).toEqual([['jo', null]]);
    vi.useRealTimers();
  });

  it('the same letters asked again, while waiting or while asking, send no second search (seen by hand, 13 Dec)', async () => {
    let release: (value: NameSuggestionGroup[]) => void = () => {};
    const slow = vi.fn(() => new Promise<NameSuggestionGroup[]>((resolve) => (release = resolve)));
    const { searcher, answers } = setup(slow);
    searcher.ask('de', ['a']);
    await vi.advanceTimersByTimeAsync(100);
    searcher.ask('de', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    expect(slow).toHaveBeenCalledTimes(1);
    searcher.ask('de', ['a']);
    searcher.ask('de', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_GAP_MS * 3);
    expect(slow).toHaveBeenCalledTimes(1);
    release(group('de'));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual([['de', group('de')]]);
    vi.useRealTimers();
  });

  it('a search still out for other letters is asked again when those letters come back', async () => {
    let release: (value: NameSuggestionGroup[]) => void = () => {};
    const slow = vi.fn(() => new Promise<NameSuggestionGroup[]>((resolve) => (release = resolve)));
    const { searcher, answers } = setup(slow);
    searcher.ask('de', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_WAIT_MS);
    searcher.ask('dex', ['a']);
    searcher.ask('de', ['a']);
    await vi.advanceTimersByTimeAsync(NAME_GAP_MS);
    expect(slow).toHaveBeenCalledTimes(1);
    release(group('de'));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual([['de', group('de')]]);
    vi.useRealTimers();
  });

  it('asks nothing without an account to search', async () => {
    const { searcher, search } = setup();
    searcher.ask('jo', []);
    await vi.advanceTimersByTimeAsync(NAME_GAP_MS);
    expect(search).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('what a screen reader hears once per search', () => {
  const name = (network: string) => (network === 'bluesky' ? 'Bluesky' : 'Mastodon');
  it('counts people per network, or says no one was found', () => {
    expect(namesFoundWords([{ socialAccountId: 'a', network: 'bluesky', people: [{ name: 'a', handle: 'a' }, { name: 'b', handle: 'b' }, { name: 'c', handle: 'c' }] }], name)).toBe('3 people on Bluesky');
    expect(
      namesFoundWords(
        [
          { socialAccountId: 'a', network: 'bluesky', people: [{ name: 'a', handle: 'a' }] },
          { socialAccountId: 'b', network: 'mastodon', people: [{ name: 'b', handle: 'b' }, { name: 'c', handle: 'c' }] },
        ],
        name,
      ),
    ).toBe('1 person on Bluesky and 2 on Mastodon');
    expect(namesFoundWords([{ socialAccountId: 'a', network: 'bluesky', people: [] }], name)).toBe('No one found');
    // Two Mastodon accounts on different servers are one network to the person.
    expect(
      namesFoundWords(
        [
          { socialAccountId: 'a', network: 'mastodon', people: [{ name: 'a', handle: 'a@one.social' }] },
          { socialAccountId: 'b', network: 'mastodon', people: [{ name: 'b', handle: 'b@two.social' }, { name: 'c', handle: 'c@two.social' }] },
        ],
        name,
      ),
    ).toBe('3 people on Mastodon');
  });
});
