import type { Post, PostSocialAccount } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { writeSummary, aboutToPostAll, addRow, allAlike, changeWholeTime, keptWords, refusedWords, reviewScheduled, stillReviewed, wholeLeavingOffer, wholePane, movedWholeWords, unscheduledWholeWords, moveWholeToDrafts, postRows, undoWholeMove, undoWholeTime, updateWholePost, wholeLine, type WholePostDeps } from './post-rows';

const NOW = Date.parse('2026-11-21T23:02:00Z');
const LATER = Date.parse('2026-11-22T17:00:00Z');
const OTHER = LATER + 3_600_000;

const SKY: PostSocialAccount = { id: 'sky', network: 'bluesky', handle: 'me.bsky.social', name: '', state: 'connected' };
const LINKED: PostSocialAccount = { id: 'linked', network: 'linkedin', handle: '', name: 'Sam Lee', state: 'connected' };
const SKY2: PostSocialAccount = { id: 'sky2', network: 'bluesky', handle: 'work.bsky.social', name: '', state: 'connected' };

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
  scheduledBy: null,
  ...more,
});

describe('the post pane, one row per account', () => {
  it('distinguishes a disconnected profile from an expired sign-in when new connections close', () => {
    const account = { ...LINKED, network: 'threads' as const, state: 'disconnected' as const };
    const held = post(account, { state: 'on_hold', problem: 'disconnected' });
    const when = { zone: 'UTC', now: NOW };
    const [blocked] = postRows([held], when, ['bluesky']);
    expect(blocked?.line.action).toBeNull();
    expect(blocked?.line.words).toContain('New Threads connections are unavailable');
    expect(blocked?.next).toBeNull();
    expect(postRows([held], when, ['threads'])[0]?.line.action?.label).toBe('Connect again');
    const expired = post({ ...account, state: 'needs_reconnecting' }, { state: 'on_hold', problem: 'needs_reconnecting' });
    expect(postRows([expired], when, [])[0]?.line.action?.label).toBe('Reconnect');
    const paused = post(account, { state: 'on_hold', problem: 'posting_paused' });
    const [restore] = postRows([paused], when, []);
    expect(restore?.next).toBeNull();
    expect(restore?.line.words).toContain('may already be on Threads');
    expect(restore?.line.words).not.toContain('Nothing was posted');
  });

  it('keeps a refusal or uncertain delivery visible without suggesting an unavailable retry', () => {
    const account = { ...LINKED, network: 'threads' as const, state: 'disconnected' as const };
    for (const problem of ['refused', 'not_on_network', 'not_found_after_check'] as const) {
      const [row] = postRows([post(account, { state: 'failed', problem })], undefined, []);
      expect(row?.next).toBeNull();
      expect(row?.line.words).toContain('New Threads connections are unavailable');
      expect(row?.line.words).not.toContain('schedule it again');
      if (problem === 'refused') expect(row?.line.words).toContain('Threads refused this post.');
      else {
        expect(row?.line.words).toContain('It may still appear.');
        expect(row?.line.words).not.toContain('Nothing was posted');
      }
    }
  });

  it('names the network and the account, with the words of its state', () => {
    const rows = postRows([post(SKY, { state: 'posted', url: 'https://bsky.app/p/1' }), post(LINKED)]);
    expect(rows.map((row) => [row.network, row.name, row.state, row.line.words, row.line.link?.href ?? null, row.next])).toEqual([
      ['bluesky', '@me.bsky.social', 'posted', 'Posted on Bluesky.', 'https://bsky.app/p/1', null],
      ['linkedin', 'Sam Lee', 'scheduled', null, null, null],
    ]);
  });

  it('offers "Try again now on LinkedIn" on a failed post, and says the posted ones will not be posted again', () => {
    const rows = postRows([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed', problem: 'refused' })]);
    expect(rows[1]).toMatchObject({ next: { kind: 'try_again', label: 'Try again now on LinkedIn' }, note: 'The Bluesky post will not be posted again.' });
    expect(rows[0]?.note).toBeNull();
    // The same words again would be refused again: the line says to edit them, and no button sends them unchanged.
    expect(postRows([post(LINKED, { state: 'failed', problem: 'duplicate' })])[0]?.next).toBeNull();
  });

  it('offers review before retrying a delivery that might still appear', () => {
    for (const problem of ['not_on_network', 'not_found_after_check'] as const) {
      const [row] = postRows([post(LINKED, { state: 'failed', problem })]);
      expect(row?.next).toEqual({ kind: 'try_again', label: 'Review retry on LinkedIn' });
    }
  });

  it('offers it on a post on hold once its account is connected again, but not while it waits for the reconnect', () => {
    const held = post({ ...LINKED, state: 'needs_reconnecting' }, { state: 'on_hold', problem: 'needs_reconnecting' });
    expect(postRows([held])[0]?.next).toBeNull();
    expect(postRows([held])[0]?.line.action).toEqual({ label: 'Reconnect', accountId: 'linked' });
    expect(postRows([{ ...held, socialAccount: { ...LINKED, state: 'connected' } }])[0]?.next).toEqual({ kind: 'try_again', label: 'Try again now on LinkedIn' });
  });

  it('offers review on TikTok only once the account can post again', () => {
    const T: PostSocialAccount = { id: 't', network: 'tiktok', handle: 'maya', name: '', state: 'connected' };
    for (const problem of ['network_choice_changed', 'video_too_long', 'account_not_private'] as const) {
      expect(postRows([post(T, { state: 'on_hold', problem, publishAt: '2026-12-10T12:00:00.000Z' })])[0]?.next).toBeNull();
    }
    expect(postRows([post(T, { state: 'on_hold', problem: 'cannot_post_now', publishAt: '2026-12-10T12:00:00.000Z' })])[0]?.next).toMatchObject({ kind: 'try_again', label: 'Review retry on TikTok' });
  });

  it('never offers Try again now on a post held for a plan, whatever its account: a new time does not help, and on a plan with no X it is refused', () => {
    const X: PostSocialAccount = { id: 'x', network: 'x', handle: 'maya', name: '', state: 'connected' };
    for (const state of ['connected', 'needs_reconnecting', 'disconnected'] as const) {
      const held = post({ ...X, state }, { state: 'on_hold', problem: 'needs_plan', publishAt: '2026-12-10T12:00:00.000Z' });
      const [row] = postRows([held]);
      expect(row?.next).toBeNull();
      expect(row?.line).toEqual({ words: "Your plan did not cover this X post at its time. Nothing was posted. Move it to drafts.", action: null, link: null });
    }
    // Beside a failed post, the failed one still offers it: only the plan's hold does not.
    const rows = postRows([post({ id: 'x', network: 'x', handle: 'maya', name: '', state: 'connected' }, { state: 'on_hold', problem: 'needs_plan' }), post(LINKED, { id: 'p-l', state: 'failed', problem: 'refused' })]);
    expect(rows.map((one) => one.next?.kind ?? null)).toEqual([null, 'try_again']);
  });

  it('offers "Post as planned" on a post Builtiz paused while its time is ahead, and never Post now once it passed: it may be on its network', () => {
    const when = { zone: 'UTC', now: NOW };
    const ahead = postRows([post(SKY, { state: 'on_hold', problem: 'posting_paused' })], when);
    expect(ahead[0]?.next).toEqual({ kind: 'as_planned', label: 'Post as planned' });
    const passed = postRows([post(SKY, { state: 'on_hold', problem: 'posting_paused', publishAt: new Date(NOW - 60_000).toISOString() })], when);
    expect(passed[0]?.next).toBeNull();
  });

  it('offers the two answers when only the person can tell', () => {
    const rows = postRows([post(LINKED, { state: 'checking', problem: 'unclear' })]);
    expect(rows[0]?.next).toEqual({ kind: 'settle', yes: "It's on LinkedIn", no: "It's not there" });
  });

  it('says a waiting post lacks the edits, with no button of its own: the one Update post acts for every account', () => {
    const rows = postRows([post(SKY, { changed: true }), post(LINKED, { changed: true }), post(SKY2)]);
    expect(rows.map((row) => [row.edited, row.next])).toEqual([
      [true, null],
      [true, null],
      [false, null],
    ]);
    expect(postRows([post(SKY, { state: 'posted', changed: true })])[0]?.edited).toBe(false);
  });

  it('shows a time only on a waiting account whose time differs from the first waiting one (the fields show that one)', () => {
    const rows = postRows([post(SKY, { state: 'posted' }), post(LINKED), post(SKY2, { publishAt: new Date(OTHER).toISOString() })]);
    expect(rows.map((row) => row.ownTime)).toEqual([false, false, true]);
  });

  it('does not offer Try again now on a failed post with no social account (the test network)', () => {
    expect(postRows([post(SKY, { state: 'failed', network: 'test', socialAccount: null })])[0]?.next).toBeNull();
  });

  it('names the account in brackets in the note when two accounts share a network', () => {
    const rows = postRows([post(SKY, { state: 'posted' }), post(SKY2, { state: 'failed', problem: 'refused' })]);
    expect(rows[1]?.note).toBe('The Bluesky (@me.bsky.social) post will not be posted again.');
  });
});

describe('a chosen account not in the post yet', () => {
  it('says it posts at once when no post of the draft still waits', () => {
    expect(addRow([post(SKY, { state: 'posted' })], 'linkedin', NOW)).toEqual({ words: 'Not posted on this account', label: 'Post now on LinkedIn', busy: 'Posting…', at: 'now' });
    expect(addRow([], 'bluesky', NOW)).toMatchObject({ label: 'Post now on Bluesky', at: 'now' });
  });
  it("schedules it at the waiting post's time while one waits", () => {
    expect(addRow([post(SKY)], 'linkedin', NOW)).toEqual({ words: 'Not scheduled on this account', label: 'Schedule on LinkedIn', busy: 'Scheduling…', at: LATER });
  });
});

describe('the line for the whole post', () => {
  it('says what posted and what did not, as "Partly posted"', () => {
    expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed' })])).toEqual({ badge: 'Partly posted', words: 'Posted on Bluesky. Not posted on LinkedIn.' });
    for (const problem of ['not_on_network', 'not_found_after_check'] as const) {
      expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed', problem })]))
        .toEqual({ badge: 'Partly posted', words: 'Posted on Bluesky. Delivery is uncertain on LinkedIn.' });
    }
    expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'on_hold', problem: 'posting_paused' })]))
      .toEqual({ badge: 'Partly posted', words: 'Posted on Bluesky. Delivery is uncertain on LinkedIn.' });
  });

  it('names the refused account in Write even when the other account on the same network is still uncertain', () => {
    const rows = [
      post(LINKED, { state: 'posted' }),
      post(SKY, { state: 'failed', problem: 'refused' }),
      post(SKY2, { state: 'failed', problem: 'not_found_after_check' }),
    ];
    expect(writeSummary(rows)).toEqual({
      badge: 'Partly posted',
      words: 'Posted on LinkedIn. Not posted on Bluesky (@me.bsky.social).',
    });
  });

  it('says nothing of its own when every account is at the same step, or none has failed yet', () => {
    expect(wholeLine([post(SKY), post(LINKED)])).toEqual({ badge: null, words: null });
    expect(wholeLine([post(SKY, { state: 'posted' }), post(LINKED, { state: 'posting' })])).toEqual({ badge: null, words: null });
    expect(wholeLine([])).toEqual({ badge: null, words: null });
  });

  it('names the account in brackets when two accounts share a network, so the line never reads "Posted on Bluesky. Not posted on Bluesky."', () => {
    expect(wholeLine([post(SKY, { state: 'posted' }), post(SKY2, { state: 'failed' }), post(LINKED, { state: 'failed' })])).toEqual({
      badge: 'Partly posted',
      words: 'Posted on Bluesky (@me.bsky.social). Not posted on Bluesky (@work.bsky.social) and LinkedIn.',
    });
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
      updateAndMoveDraft: vi.fn(async () => ({ updated: [], kept: [] })),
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
    expect(movedWholeWords(result.ok ? result.value : { draftId: 'd1', canceled: [], kept: [] })).toBe('Moved to drafts. LinkedIn was already posting, so its post was not moved.');
    expect(movedWholeWords({ draftId: 'd1', canceled: ['a', 'b'], kept: [] })).toBe('Moved to drafts.');
    // The same action, pressed as "Unschedule" in the open post's bar.
    expect(unscheduledWholeWords({ draftId: 'd1', canceled: ['a', 'b'], kept: [] })).toBe('Unscheduled.');
  });

  it.each([
    { state: 'failed', problem: 'not_on_network' },
    { state: 'failed', problem: 'not_found_after_check' },
    { state: 'on_hold', problem: 'posting_paused' },
    { state: 'checking', problem: 'unclear' },
  ] as const)('asks the person to check a kept post with $problem', (state) => {
    const kept = [post(SKY, { state: 'posted' }), post(LINKED, state)];
    expect(writeSummary(kept)).toEqual({ badge: null, words: null });
    const moved = { draftId: 'd1', canceled: ['p-other'], kept };
    expect(unscheduledWholeWords(moved)).toBe('Unscheduled. Bluesky already posted it, so its post was not moved. Check LinkedIn again.');
    expect(movedWholeWords(moved)).toBe('Moved to drafts. Bluesky already posted it, so its post was not moved. Check LinkedIn again.');
    expect(keptWords([kept[1]!], 'words')).toBe('Check LinkedIn again.');
  });

  it('says why each kept post stayed: posted, still posting, or failed (never "already posting" for a failed one)', () => {
    const kept = [post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed' })];
    expect(movedWholeWords({ draftId: 'd1', canceled: [], kept })).toBe('Moved to drafts. Bluesky already posted it, so its post was not moved. LinkedIn did not post, so its post stays in Failed.');
    expect(keptWords(kept, 'words')).toBe('Bluesky already posted it, so its post keeps its words. LinkedIn did not post, so its post keeps its words.');
  });

  it('counts posts, not networks, and names each account when two share a network', () => {
    const kept = [post(SKY, { state: 'posting' }), post(SKY2, { state: 'checking' })];
    expect(movedWholeWords({ draftId: 'd1', canceled: [], kept })).toBe('Moved to drafts. Bluesky (@me.bsky.social) and Bluesky (@work.bsky.social) were already posting, so their posts were not moved.');
    expect(keptWords([post(SKY, { state: 'posted' })], 'time', [post(SKY2)])).toBe('Bluesky (@me.bsky.social) already posted it, so its post keeps its time.');
  });

  it("shows the API's sentence when nothing could move", async () => {
    const refused = deps({ cancelDraft: vi.fn(async () => Promise.reject(new Refused('This post has already started posting. Nothing was changed.'))) });
    expect(await moveWholeToDrafts(refused, 'd1')).toEqual({ ok: false, message: 'This post has already started posting. Nothing was changed.' });
  });

  it('asks the person to check when the whole move has no reply', async () => {
    const offline = deps({ cancelDraft: vi.fn(async () => Promise.reject(new Error('offline'))) });
    expect(await moveWholeToDrafts(offline, 'd1')).toEqual({
      ok: false, uncertain: true, message: "Builtiz couldn't confirm the move to drafts. Open the post to check its status.",
    });
  });

  it('Undo returns confirmed restores and names the accounts that need a reread after a partial reply', async () => {
    const some = deps({ restore: vi.fn(async (id: string) => {
      if (id === 'p-sky') return post(SKY);
      if (id === 'p-linked') throw new Error('offline');
      throw new Refused('This post was not scheduled again.');
    }) });
    expect(await undoWholeMove(some, ['p-sky', 'p-linked', 'p-other'])).toEqual({
      restored: [post(SKY)],
      problem: "Builtiz couldn't confirm the undo for every account. Open the post to check each account.",
    });
  });

  it('Undo distinguishes a confirmed refusal and all confirmed restores', async () => {
    const refused = deps({ restore: vi.fn(async (id: string) => {
      if (id === 'p-sky') return post(SKY);
      throw new Refused('This post was not scheduled again.');
    }) });
    expect(await undoWholeMove(refused, ['p-sky', 'p-linked'])).toEqual({
      restored: [post(SKY)],
      problem: "Builtiz couldn't undo this for every account. Open the post to check each account.",
    });
    expect(await undoWholeMove(deps(), ['p-sky'])).toEqual({ restored: [post(SKY)], problem: null });
  });
});

describe('Update post, for the whole post', () => {
  const shown = [post(SKY), post(LINKED)];
  const saver = (saveState = 'saved', posts = shown) => ({ flush: vi.fn(async () => {}), snapshot: () => ({ id: 'd1', exists: true, saveState, revision: 7, posts }) as never });

  it('captures only scheduled posts, including the test network and distinct accounts on one network', () => {
    const test = post(SKY, { id: 'test', network: 'test', socialAccount: null });
    expect(reviewScheduled('d1', [post(SKY), post(SKY2), test, post(LINKED, { state: 'on_hold' })])).toMatchObject({
      draftId: 'd1',
      reviewed: [{ postId: 'p-sky', socialAccountId: 'sky' }, { postId: 'p-sky2', socialAccountId: 'sky2' }, { postId: 'test', socialAccountId: null }],
    });
  });

  it.each([
    ['a move on the same network', [post(SKY2, { id: 'p-sky' })]],
    ['a replacement on the same account', [post(SKY, { id: 'replacement' })]],
    ['an extra account', [post(SKY), post(SKY2)]],
  ] as const)('refuses %s even when saving recovered the newest revision', async (_, after) => {
    const calls = deps();
    const review = reviewScheduled('d1', [post(SKY)]);
    const open = saver('saved', [...after]);
    const result = await updateWholePost(calls, open, review);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('accounts') });
    expect(calls.api.updateDraft).not.toHaveBeenCalled();
  });

  it('sends what was typed first, then every post still scheduled takes its own network’s words', async () => {
    const update = vi.fn(async () => ({ updated: [post(SKY)], kept: [post(LINKED, { state: 'posted' })] }));
    const open = saver('saved', [post(SKY), post(LINKED, { state: 'posted' })]);
    const result = await updateWholePost(deps({ updateDraft: update }), open, reviewScheduled('d1', shown));
    expect(open.flush).toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith('d1', 7, [{ postId: 'p-sky', socialAccountId: 'sky' }, { postId: 'p-linked', socialAccountId: 'linked' }]);
    expect(result).toEqual({ ok: true, value: { updated: [post(SKY)], kept: [post(LINKED, { state: 'posted' })] } });
    expect(keptWords(result.ok ? result.value.kept : [], 'words')).toBe('LinkedIn already posted it, so its post keeps its words.');
  });

  it('sends both changes with the reviewed time on every waiting copy', async () => {
    const posts = [post(SKY), post(LINKED, { publishAt: new Date(OTHER).toISOString() })];
    const calls = deps();
    const result = await updateWholePost(calls, saver('saved', posts), reviewScheduled('d1', posts), OTHER);
    expect(result.ok).toBe(true);
    expect(calls.api.updateAndMoveDraft).toHaveBeenCalledExactlyOnceWith('d1', 7, new Date(OTHER).toISOString(), [
      { postId: 'p-sky', socialAccountId: 'sky', ifPublishAt: posts[0]!.publishAt },
      { postId: 'p-linked', socialAccountId: 'linked', ifPublishAt: posts[1]!.publishAt },
    ]);
    expect(calls.api.updateDraft).not.toHaveBeenCalled();
    expect(calls.api.changeTime).not.toHaveBeenCalled();
  });

  it('refuses the combined request when a time changes as the draft saves', async () => {
    const calls = deps();
    const posts = [post(SKY), post(LINKED, { publishAt: new Date(OTHER).toISOString() })];
    expect(await updateWholePost(calls, saver('saved', posts), reviewScheduled('d1', shown), OTHER)).toMatchObject({ ok: false });
    expect(calls.api.updateAndMoveDraft).not.toHaveBeenCalled();
    expect(calls.api.updateDraft).not.toHaveBeenCalled();
  });

  it('changes nothing when the save did not land, and shows the API naming a network that no longer fits', async () => {
    expect(await updateWholePost(deps(), saver('failed'), reviewScheduled('d1', shown))).toEqual({ ok: false, message: "Builtiz couldn't save this draft, so the post was not changed. Try again." });
    const refused = deps({ updateDraft: vi.fn(async () => Promise.reject(new Refused('Cut 4 characters to post this on Bluesky. The post was not changed.'))) });
    expect(await updateWholePost(refused, saver(), reviewScheduled('d1', shown))).toEqual({ ok: false, message: 'Cut 4 characters to post this on Bluesky. The post was not changed.' });
  });
});

describe('Change time, for the whole post', () => {
  it('moves every account waiting for the plan ahead of its time too (a time with room posts it); no other hold moves', async () => {
    const api = deps();
    const held = { state: 'on_hold' as const, problem: 'needs_plan' as const, planUntil: '2027-01-14T17:30:00.000Z' };
    const result = await changeWholeTime(api, [post(SKY, held), post(LINKED, held), post(SKY, { id: 'p-paused', state: 'on_hold', problem: 'posting_paused' })], OTHER);
    expect(api.api.changeTime).toHaveBeenCalledTimes(2);
    expect(api.api.changeTime).toHaveBeenCalledWith('p-linked', new Date(OTHER).toISOString(), { network: 'linkedin', ifPublishAt: new Date(LATER).toISOString(), ifSocialAccountId: 'linked' });
    expect(result.moved.map((moved) => moved.post.id)).toEqual(['p-sky', 'p-linked']);
    expect(result.stayed.map((stayed) => stayed.id)).toEqual(['p-paused']);
  });

  it('moves every account still waiting, each only from the time the person saw, and names any that stayed', async () => {
    const api = deps();
    const result = await changeWholeTime(api, [post(SKY), post(LINKED, { state: 'posting' })], OTHER);
    expect(api.api.changeTime).toHaveBeenCalledTimes(1);
    expect(api.api.changeTime).toHaveBeenCalledWith('p-sky', new Date(OTHER).toISOString(), { network: 'bluesky', ifPublishAt: new Date(LATER).toISOString(), ifSocialAccountId: 'sky' });
    expect(result.moved.map((moved) => moved.post.id)).toEqual(['p-sky']);
    expect(result.moved[0]?.from).toBe(new Date(LATER).toISOString());
    expect(result.stayed.map((stayed) => stayed.id)).toEqual(['p-linked']);
    expect(result.problem).toBeNull();
    expect(keptWords(result.stayed, 'time')).toBe('LinkedIn was already posting, so its post keeps its time.');
  });

  it('refuses a time Builtiz cannot use before sending anything', async () => {
    const api = deps();
    expect(await changeWholeTime(api, [post(SKY)], NOW - 1)).toEqual({ moved: [], stayed: [], refused: [], problem: 'That time has passed. Choose a later time.' });
    expect(api.api.changeTime).not.toHaveBeenCalled();
  });

  it('a post the API refuses is kept apart from those that had started, with its own sentence, never called started', async () => {
    const api = deps({ changeTime: vi.fn(async (id: string, at: string) => (id === 'p-sky' ? post(SKY, { publishAt: at }) : Promise.reject(new Refused("This post's time changed somewhere else. Nothing was changed.")))) });
    const posts = [post(SKY), post(LINKED)];
    const result = await changeWholeTime(api, posts, OTHER);
    expect(result.moved.map((moved) => moved.post.id)).toEqual(['p-sky']);
    expect(result.stayed).toEqual([]);
    expect(result.refused.map((one) => [one.post.id, one.sentence])).toEqual([['p-linked', "This post's time changed somewhere else. Nothing was changed."]]);
    expect(result.problem).toBe("This post's time changed somewhere else. Nothing was changed.");
    expect(keptWords(result.stayed, 'time')).toBeNull();
    expect(refusedWords(result.refused, posts)).toBe("LinkedIn was not moved. This post's time changed somewhere else.");
  });

  it('a post that got no answer is named as unconfirmed, with what to do', async () => {
    const api = deps({ changeTime: vi.fn(async (id: string, at: string) => (id === 'p-sky' ? post(SKY, { publishAt: at }) : Promise.reject(new Error('offline')))) });
    const posts = [post(SKY), post(SKY2)];
    const result = await changeWholeTime(api, posts, OTHER);
    expect(refusedWords(result.refused, posts)).toBe('Builtiz could not confirm the time change for Bluesky (@work.bsky.social). Check Calendar before trying again.');
  });

  it('prioritizes reconciliation when no changes were confirmed and a refusal preceded a lost reply', async () => {
    const api = deps({ changeTime: vi.fn(async (id: string) => Promise.reject(id === 'p-sky' ? new Refused('This post started posting.') : new Error('offline'))) });
    const result = await changeWholeTime(api, [post(SKY), post(LINKED)], OTHER);
    expect(result.moved).toEqual([]);
    expect(result.problem).toBe("Builtiz couldn't confirm the change. Check Calendar before trying again.");
  });

  it('Undo moves each one back, only while it is still at the new time', async () => {
    const api = deps();
    const moved = [{ post: post(SKY, { publishAt: new Date(OTHER).toISOString() }), from: new Date(LATER).toISOString() }];
    const back = await undoWholeTime(api, moved);
    expect(api.api.changeTime).toHaveBeenCalledWith('p-sky', new Date(LATER).toISOString(), { network: 'bluesky', ifPublishAt: new Date(OTHER).toISOString(), ifSocialAccountId: 'sky' });
    expect(back).toEqual({ back: [post(SKY, { publishAt: new Date(LATER).toISOString() })], problem: null });
    const some = deps({ changeTime: vi.fn(async () => Promise.reject(new Refused('no'))) });
    expect((await undoWholeTime(some, moved)).problem).toBe("Builtiz couldn't change the time back on every account. Open the post to check each time.");
  });
});

describe('the pane of the whole post', () => {
  const draft = (posts: Post[], text = 'Hello', versions = {}) => ({ text, versions, posts });
  it('schedules what fits when nothing waits or went out', () => {
    expect(wholePane(draft([]))).toMatchObject({ mode: 'schedule', editable: true });
    expect(wholePane(draft([post(SKY, { state: 'failed' })]))).toMatchObject({ mode: 'schedule', editable: true });
  });
  it('keeps a single restore pause read-only until its time passes', () => {
    const held = post(SKY, { state: 'on_hold', problem: 'posting_paused' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      expect(wholePane(draft([held], 'New words'))).toMatchObject({ editable: false, text: held.text });
      now.mockReturnValue(LATER);
      expect(wholePane(draft([held], 'New words'))).toMatchObject({ editable: true, text: 'New words' });
    } finally {
      now.mockRestore();
    }
  });
  it('updates while a post waits, and sees a change per network as it is typed', () => {
    const pane = wholePane(draft([post(SKY), post(LINKED)], 'Hello', { bluesky: 'Hi' }));
    expect(pane).toMatchObject({ mode: 'update', editable: true, changed: true, publishAt: new Date(LATER).toISOString() });
    expect(pane.waiting.map((one) => one.id)).toEqual(['p-sky', 'p-linked']);
    expect(wholePane(draft([post(SKY), post(LINKED)])).changed).toBe(false);
    // Images count as the words do: a waiting post without the draft's image is changed; one read from a list (no images named) is not.
    const picture = { id: 'm1', kind: 'image' as const, url: '/api/media/m1/file', description: '', contentType: 'image/jpeg', width: 4, height: 3, bytes: 10 };
    expect(wholePane({ ...draft([{ ...post(SKY), media: [] }]), media: [picture] }).changed).toBe(true);
    expect(wholePane({ ...draft([{ ...post(SKY), media: [picture] }]), media: [picture] }).changed).toBe(false);
    expect(wholePane({ ...draft([post(SKY)]), media: [picture] }).changed).toBe(false);
  });
  it('keeps the words editable when one posted and one failed: the failed one is tried again with them', () => {
    expect(wholePane(draft([post(SKY, { state: 'posted' }), post(LINKED, { state: 'failed' })], 'New'))).toMatchObject({ mode: 'none', editable: true });
  });
  it('shows the words that went once every post went out, and names newer words as not posted', () => {
    expect(wholePane(draft([post(SKY, { state: 'posted' })], 'New words'))).toMatchObject({ mode: 'none', editable: false, text: 'Hello', unposted: 'The earlier text was posted. Your changes were not.', copy: true });
    expect(wholePane(draft([post(SKY, { state: 'posted' })]))).toMatchObject({ editable: false, unposted: null, copy: false });
  });
});

describe('leaving the pane with something the post lacks', () => {
  const base = { id: 'd1', revision: 4, saveState: 'saved', versions: {} };
  const review = reviewScheduled('d1', [post(SKY), post(LINKED)]);
  it('guards both the press and the offer against a time changed during the save', () => {
    const posts = [post(SKY, { publishAt: new Date(LATER + 60_000).toISOString() })];
    expect(stillReviewed(posts, review.reviewed, review.times)).toBe(false);
    expect(wholeLeavingOffer({ ...base, text: 'Hello', posts }, OTHER, NOW, review)).toEqual(expect.stringContaining('time'));
    // A change to the time alone does not prevent a separate edit to the words.
    expect(wholeLeavingOffer({ ...base, text: 'New', posts }, null, NOW, review)).toMatchObject({ revision: 4, time: null });
  });
  it('requires review if the save recovered a revision with a new account or a different draft', () => {
    const moved = { ...base, text: 'New', posts: [post(SKY2, { id: 'p-sky' })] };
    expect(wholeLeavingOffer(moved, OTHER, NOW, review)).toEqual(expect.stringContaining('accounts'));
    expect(wholeLeavingOffer({ ...moved, id: 'other', posts: [post(SKY)] }, null, NOW, review)).toBeNull();
  });
  it('offers the saved words for every waiting post', () => {
    expect(wholeLeavingOffer({ ...base, text: 'New', posts: [post(SKY), post(LINKED)] }, null, NOW, review)).toEqual({ draftId: 'd1', reviewed: review.reviewed, revision: 4, time: null });
  });
  it('offers a chosen time for each waiting post, from the time it had', () => {
    expect(wholeLeavingOffer({ ...base, text: 'Hello', posts: [post(SKY), post(LINKED, { state: 'posted' })] }, OTHER, NOW, review)).toEqual({
      draftId: 'd1',
      reviewed: review.reviewed,
      revision: null,
      time: { at: OTHER, posts: [{ id: 'p-sky', review: { network: 'bluesky', ifPublishAt: new Date(LATER).toISOString(), ifSocialAccountId: 'sky' } }] },
    });
  });
  it('keeps an invalid or expired choice from becoming a words-only offer', () => {
    const posts = [post(SKY), post(LINKED)];
    const changed = { ...base, text: 'New', posts };
    expect(typeof wholeLeavingOffer(changed, NOW, NOW, review)).toBe('string');
    expect(wholeLeavingOffer(changed, 'Choose a date and a time.', NOW, review)).toBe('Choose a date and a time.');
    const refreshed = posts.map((one) => ({ ...one, publishAt: new Date(OTHER).toISOString() }));
    expect(typeof wholeLeavingOffer({ ...changed, posts: refreshed }, OTHER, NOW, review)).toBe('string');
  });

  it('offers nothing when nothing waits, or nothing differs', () => {
    expect(wholeLeavingOffer({ ...base, text: 'New', posts: [post(SKY, { state: 'posted' })] }, null, NOW, review)).toBeNull();
    expect(wholeLeavingOffer({ ...base, text: 'Hello', posts: [post(SKY)] }, LATER, NOW, review)).toBeNull();
  });
});

describe('the line over posts about to be posted', () => {
  it('names every network, and offers its own stop only while no message does', () => {
    expect(aboutToPostAll([post(SKY), post(LINKED)], false)).toEqual({ words: 'Posting on Bluesky and LinkedIn in a few seconds.', stop: true });
    expect(aboutToPostAll([{ network: 'test', socialAccount: null }], true)).toEqual({ words: 'This will be posted in a few seconds.', stop: false });
  });
});

describe('the rows of a post, said in one line', () => {
  it('when every account waits at the same time with nothing to do', () => {
    expect(allAlike(postRows([post(SKY), post(LINKED)]), 0)).toBe(true);
  });
  it('never for one account, an account to add, a row that needs the person, a time that differs, or posted posts with their own links', () => {
    expect(allAlike(postRows([post(SKY)]), 0)).toBe(false);
    expect(allAlike(postRows([post(SKY), post(LINKED)]), 1)).toBe(false);
    expect(allAlike(postRows([post(SKY), post(LINKED, { state: 'failed', problem: 'refused' })]), 0)).toBe(false);
    expect(allAlike(postRows([post(SKY), post(LINKED, { publishAt: new Date(LATER + 3_600_000).toISOString() })]), 0)).toBe(false);
    expect(allAlike(postRows([post(SKY, { state: 'posted', url: 'https://bsky.app/p/1' }), post(LINKED, { state: 'posted' })]), 0)).toBe(false);
  });
});
