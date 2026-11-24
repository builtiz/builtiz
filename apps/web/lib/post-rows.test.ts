import type { Post, PostSocialAccount } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { aboutToPostAll, changeWholeTime, keptWords, wholeLeavingOffer, wholePane, movedWholeWords, moveWholeToDrafts, postRows, undoWholeMove, undoWholeTime, updateWholePost, wholeLine, type WholePostDeps } from './post-rows';

const NOW = Date.parse('2026-11-21T23:02:00Z');
const LATER = Date.parse('2026-11-22T17:00:00Z');
const OTHER = LATER + 3_600_000;

const SKY: PostSocialAccount = { id: 'sky', network: 'bluesky', handle: 'me.bsky.social', name: '', state: 'connected' };
const LINKED: PostSocialAccount = { id: 'linked', network: 'linkedin', handle: '', name: 'Sam Lee', state: 'connected' };

const post = (account: PostSocialAccount, more: Partial<Post> = {}): Post => ({
  id: `p-${account.id}`,
  draftId: 'd1',
  title: '',
  text: 'Hello',
  state: 'scheduled',
  publishAt: new Date(LATER).toISOString(),
  postedAt: null,
  network: account.network,
  socialAccount: account,
  url: null,
  problem: null,
  changed: false,
  ...more,
});

describe('the post pane, one row per account', () => {
  it('names the network and the account, with the words of its state', () => {
    const rows = postRows([post(SKY, { state: 'posted', url: 'https://bsky.app/p/1' }), post(LINKED)]);
    expect(rows.map((row) => [row.network, row.name, row.state, row.line.words, row.line.link?.href ?? null, row.next])).toEqual([
      ['bluesky', '@me.bsky.social', 'posted', 'Posted on Bluesky.', 'https://bsky.app/p/1', null],
      ['linkedin', 'Sam Lee', 'scheduled', null, null, null],
    ]);
  });

  it('offers "Try again on LinkedIn" on a failed post, and says the posted ones will not be posted again', () => {
    const rows = postRows([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed', problem: 'refused' })]);
    expect(rows[1]).toMatchObject({ next: { kind: 'try_again', label: 'Try again on LinkedIn' }, note: 'The Bluesky post will not be posted again.' });
    expect(rows[0]?.note).toBeNull();
  });

  it('offers it on a post on hold once its account is connected again, but not while it waits for the reconnect', () => {
    const held = post({ ...LINKED, state: 'needs_reconnecting' }, { state: 'on_hold', problem: 'needs_reconnecting' });
    expect(postRows([held])[0]?.next).toBeNull();
    expect(postRows([held])[0]?.line.action).toEqual({ label: 'Reconnect', accountId: 'linked' });
    expect(postRows([{ ...held, socialAccount: { ...LINKED, state: 'connected' } }])[0]?.next).toEqual({ kind: 'try_again', label: 'Try again on LinkedIn' });
  });

  it('offers the two answers when only the person can tell, and Update post when the post lacks the newest words', () => {
    const rows = postRows([post(LINKED, { state: 'checking', problem: 'unclear' }), post(SKY, { changed: true })]);
    expect(rows[0]?.next).toEqual({ kind: 'settle', yes: "It's on LinkedIn", no: "It's not there" });
    expect(rows[1]?.next).toEqual({ kind: 'update', label: 'Update post' });
  });
});

describe('the line for the whole post', () => {
  it('says what posted and what did not, as "Partly posted"', () => {
    expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed' })])).toEqual({ badge: 'Partly posted', words: 'Posted on Bluesky. Not posted on LinkedIn.' });
  });

  it('says nothing of its own when every account is at the same step, or none has failed yet', () => {
    expect(wholeLine([post(SKY), post(LINKED)])).toEqual({ badge: null, words: null });
    expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'posting' })])).toEqual({ badge: null, words: null });
    expect(wholeLine([])).toEqual({ badge: null, words: null });
  });
});

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

function deps(api: Partial<WholePostDeps['api']> = {}): WholePostDeps {
  return {
    api: {
      cancelDraft: vi.fn(async () => ({ draftId: 'd1', canceled: ['p-sky'], kept: [] })),
      updateDraft: vi.fn(async () => ({ updated: [], kept: [] })),
      restore: vi.fn(async (id: string) => post(id === 'p-sky' ? SKY : LINKED)),
      changeTime: vi.fn(async (id: string, at: string) => post(id === 'p-sky' ? SKY : LINKED, { publishAt: at })),
      ...api,
    },
    now: () => NOW,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
  };
}

describe('Move to drafts, for the whole post', () => {
  it('moves every account still waiting in one press, and names any that had started', async () => {
    const moved = deps({ cancelDraft: vi.fn(async () => ({ draftId: 'd1', canceled: ['p-sky'], kept: [post(LINKED, { state: 'posting' })] })) });
    const result = await moveWholeToDrafts(moved, 'd1');
    expect(result).toEqual({ ok: true, value: { draftId: 'd1', canceled: ['p-sky'], kept: [post(LINKED, { state: 'posting' })] } });
    expect(movedWholeWords(result.ok ? result.value : { draftId: 'd1', canceled: [], kept: [] })).toBe('Moved to drafts. The LinkedIn post had already started, so it stays.');
    expect(movedWholeWords({ draftId: 'd1', canceled: ['a', 'b'], kept: [] })).toBe('Moved to drafts.');
  });

  it("shows the API's sentence when nothing could move", async () => {
    const refused = deps({ cancelDraft: vi.fn(async () => Promise.reject(new Refused('This post has already started posting. Nothing was changed.'))) });
    expect(await moveWholeToDrafts(refused, 'd1')).toEqual({ ok: false, message: 'This post has already started posting. Nothing was changed.' });
  });

  it('Undo puts back each post that moved, and says when one could not come back', async () => {
    const some = deps({ restore: vi.fn(async (id: string) => (id === 'p-sky' ? post(SKY) : Promise.reject(new Refused('no')))) });
    expect(await undoWholeMove(some, ['p-sky', 'p-linked'])).toEqual({ restored: [post(SKY)], problem: "Builtiz couldn't undo this on every network. Open the post and schedule it again there." });
    expect(await undoWholeMove(deps(), ['p-sky'])).toEqual({ restored: [post(SKY)], problem: null });
  });
});

describe('Update post, for the whole post', () => {
  const saver = (saveState = 'saved') => ({ flush: vi.fn(async () => {}), snapshot: () => ({ id: 'd1', exists: true, saveState, revision: 7 }) as never });

  it('sends what was typed first, then every post still scheduled takes its own network’s words', async () => {
    const update = vi.fn(async () => ({ updated: [post(SKY)], kept: [post(LINKED, { state: 'posted' })] }));
    const open = saver();
    const result = await updateWholePost(deps({ updateDraft: update }), open, 'd1');
    expect(open.flush).toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith('d1', 7);
    expect(result).toEqual({ ok: true, value: { updated: [post(SKY)], kept: [post(LINKED, { state: 'posted' })] } });
    expect(keptWords(result.ok ? result.value.kept : [], 'words')).toBe('The LinkedIn post had already started, so it keeps its words.');
  });

  it('changes nothing when the save did not land, and shows the API naming a network that no longer fits', async () => {
    expect(await updateWholePost(deps(), saver('failed'), 'd1')).toEqual({ ok: false, message: "Builtiz couldn't save this draft, so the post was not changed. Try again." });
    const refused = deps({ updateDraft: vi.fn(async () => Promise.reject(new Refused('Cut 4 characters to post this on Bluesky. The post was not changed.'))) });
    expect(await updateWholePost(refused, saver(), 'd1')).toEqual({ ok: false, message: 'Cut 4 characters to post this on Bluesky. The post was not changed.' });
  });
});

describe('Change time, for the whole post', () => {
  it('moves every account still waiting, each only from the time the person saw, and names any that stayed', async () => {
    const api = deps();
    const result = await changeWholeTime(api, [post(SKY), post(LINKED, { state: 'posting' })], OTHER);
    expect(api.api.changeTime).toHaveBeenCalledTimes(1);
    expect(api.api.changeTime).toHaveBeenCalledWith('p-sky', new Date(OTHER).toISOString(), new Date(LATER).toISOString());
    expect(result.moved.map((moved) => moved.post.id)).toEqual(['p-sky']);
    expect(result.moved[0]?.from).toBe(new Date(LATER).toISOString());
    expect(result.stayed.map((stayed) => stayed.id)).toEqual(['p-linked']);
    expect(result.problem).toBeNull();
    expect(keptWords(result.stayed, 'time')).toBe('The LinkedIn post had already started, so it keeps its time.');
  });

  it('refuses a time Builtiz cannot use before sending anything', async () => {
    const api = deps();
    expect(await changeWholeTime(api, [post(SKY)], NOW - 1)).toEqual({ moved: [], stayed: [], problem: 'That time has passed. Choose a later time.' });
    expect(api.api.changeTime).not.toHaveBeenCalled();
  });

  it('a post the API refuses stays, and its sentence is answered', async () => {
    const api = deps({ changeTime: vi.fn(async (id: string, at: string) => (id === 'p-sky' ? post(SKY, { publishAt: at }) : Promise.reject(new Refused("This post's time changed somewhere else. Nothing was changed.")))) });
    const result = await changeWholeTime(api, [post(SKY), post(LINKED)], OTHER);
    expect(result.moved.map((moved) => moved.post.id)).toEqual(['p-sky']);
    expect(result.stayed.map((stayed) => stayed.id)).toEqual(['p-linked']);
    expect(result.problem).toBe("This post's time changed somewhere else. Nothing was changed.");
  });

  it('Undo moves each one back, only while it is still at the new time', async () => {
    const api = deps();
    const moved = [{ post: post(SKY, { publishAt: new Date(OTHER).toISOString() }), from: new Date(LATER).toISOString() }];
    const back = await undoWholeTime(api, moved);
    expect(api.api.changeTime).toHaveBeenCalledWith('p-sky', new Date(LATER).toISOString(), new Date(OTHER).toISOString());
    expect(back).toEqual({ back: [post(SKY, { publishAt: new Date(LATER).toISOString() })], problem: null });
  });
});

describe('the pane of the whole post', () => {
  const draft = (posts: Post[], text = 'Hello', versions = {}) => ({ text, versions, posts });
  it('schedules what fits when nothing waits or went out', () => {
    expect(wholePane(draft([]))).toMatchObject({ mode: 'schedule', editable: true });
    expect(wholePane(draft([post(SKY, { state: 'failed' })]))).toMatchObject({ mode: 'schedule', editable: true });
  });
  it('updates while a post waits, and sees a change per network as it is typed', () => {
    const pane = wholePane(draft([post(SKY), post(LINKED)], 'Hello', { bluesky: 'Hi' }));
    expect(pane).toMatchObject({ mode: 'update', editable: true, changed: true, publishAt: new Date(LATER).toISOString() });
    expect(pane.waiting.map((one) => one.id)).toEqual(['p-sky', 'p-linked']);
    expect(wholePane(draft([post(SKY), post(LINKED)])).changed).toBe(false);
  });
  it('keeps the words editable when one posted and one failed: the failed one is tried again with them', () => {
    expect(wholePane(draft([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed' })], 'New'))).toMatchObject({ mode: 'none', editable: true });
  });
  it('shows the words that went once every post went out, and names newer words as not posted', () => {
    expect(wholePane(draft([post(SKY, { state: 'posted' })], 'New words'))).toMatchObject({ mode: 'none', editable: false, text: 'Hello', unposted: 'The earlier version was posted. Your changes were not.', copy: true });
    expect(wholePane(draft([post(SKY, { state: 'posted' })]))).toMatchObject({ editable: false, unposted: null, copy: false });
  });
});

describe('leaving the pane with something the post lacks', () => {
  const base = { id: 'd1', revision: 4, saveState: 'saved', versions: {} };
  it('offers the saved words for every waiting post', () => {
    expect(wholeLeavingOffer({ ...base, text: 'New', posts: [post(SKY), post(LINKED)] }, null, NOW)).toEqual({ draftId: 'd1', revision: 4, time: null });
  });
  it('offers a chosen time for each waiting post, from the time it had', () => {
    expect(wholeLeavingOffer({ ...base, text: 'Hello', posts: [post(SKY), post(LINKED, { state: 'posted' })] }, OTHER, NOW)).toEqual({
      draftId: 'd1',
      revision: null,
      time: { at: OTHER, posts: [{ id: 'p-sky', from: new Date(LATER).toISOString() }] },
    });
  });
  it('offers nothing when nothing waits, or nothing differs', () => {
    expect(wholeLeavingOffer({ ...base, text: 'New', posts: [post(SKY, { state: 'posted' })] }, null, NOW)).toBeNull();
    expect(wholeLeavingOffer({ ...base, text: 'Hello', posts: [post(SKY)] }, LATER, NOW)).toBeNull();
  });
});

describe('the line over posts about to be posted', () => {
  it('names every network, and offers its own stop only while no message does', () => {
    expect(aboutToPostAll([post(SKY), post(LINKED)], false)).toEqual({ words: 'Posting on Bluesky and LinkedIn in a few seconds.', stop: true });
    expect(aboutToPostAll([{ network: 'test' }], true)).toEqual({ words: 'This will be posted in a few seconds.', stop: false });
  });
});
