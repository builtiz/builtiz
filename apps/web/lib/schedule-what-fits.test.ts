import { isScheduled, type Post, type PostSocialAccount } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Snapshot } from './draft-saver';
import { keepCheckAnswers } from './schedule-checks';
import { addToPostOffer, addToPostWhen, leftByApi, mainButton, targetsLine, postingSoonAllWords, postsMade, scheduledAllSentence, scheduleWhatFits, targetNames, tryAgainLabel, whatFits, type ActionApi, type ActionDeps, type TargetAccount } from './schedule-actions';

const NOW = Date.parse('2026-11-21T23:02:00Z');
const LATER = Date.parse('2026-11-22T17:00:00Z');

const SKY: TargetAccount = { id: 'sky', network: 'bluesky', handle: 'me.bsky.social', name: 'Me', state: 'connected' };
const SKY_2: TargetAccount = { id: 'sky2', network: 'bluesky', handle: 'work.bsky.social', name: 'Work', state: 'connected' };
const LINKED: TargetAccount = { id: 'linked', network: 'linkedin', handle: '', name: 'Me at work', state: 'connected' };

const post = (account: PostSocialAccount | null, more: Partial<Post> = {}): Post => ({
  id: `p-${account?.id ?? 'test'}`,
  draftId: 'd1',
  title: '',
  text: 'Hello',
  state: 'scheduled',
  publishAt: new Date(LATER).toISOString(),
  postedAt: null,
  network: account?.network ?? 'test',
  socialAccount: account,
  url: null,
  problem: null,
  changed: false,
  scheduledBy: null,
  ...more,
});

const words = (text: string, versions = {}) => ({ text, versions });

describe('what fits', () => {
  it('schedules every chosen account whose network’s words fit, and leaves the others out with the reason', () => {
    const plan = whatFits([SKY, LINKED], words('x'.repeat(312)));
    expect(plan.targets).toEqual([LINKED]);
    expect(plan.left).toEqual([{ account: SKY, reason: 'Bluesky is 12 characters over, so this will not post there.' }]);
  });

  it("counts each network's own words: a Bluesky version that fits puts Bluesky back in", () => {
    expect(whatFits([SKY, LINKED], words('x'.repeat(312), { bluesky: 'short' })).targets).toEqual([SKY, LINKED]);
  });

  it('says 1 character, and asks for words when there are none', () => {
    expect(whatFits([SKY], words('x'.repeat(301))).left[0]?.reason).toBe('Bluesky is 1 character over, so this will not post there.');
    // Threads takes at most 5 different links: a sixth leaves it out before Schedule, never at the moment it posts.
    const THREADS: TargetAccount = { id: 'th', network: 'threads', handle: 'me', name: 'Me', state: 'connected' };
    expect(whatFits([THREADS], words('https://a0.example https://a1.example https://a2.example https://a3.example https://a4.example https://a5.example')).left[0]?.reason).toBe('Threads takes at most 5 different links, and this has 6, so this will not post there.');
    expect(whatFits([SKY, LINKED], words('   ')).left.map((row) => row.reason)).toEqual(['Write something first.', 'Write something first.']);
    // A network with words of its own is judged by those.
    expect(whatFits([SKY, LINKED], words('', { linkedin: 'Hello' })).targets).toEqual([LINKED]);
    // An empty version says where.
    expect(whatFits([SKY, LINKED], words('Hello', { bluesky: ' ' })).left[0]?.reason).toBe('The Bluesky version is empty, so this will not post there.');
  });

  it('an account that already has a live post is neither sent again nor left out; a failed one is sent again', () => {
    const plan = whatFits([SKY, LINKED], words('Hello'), [post(SKY), post(LINKED, { state: 'failed' })]);
    expect(plan.targets).toEqual([LINKED]);
    expect(plan.already).toEqual([SKY]);
    expect(plan.left).toEqual([]);
  });
});

describe('an account the API leaves out at the press', () => {
  const MAYA: TargetAccount = { id: 'maya', network: 'mastodon', handle: 'maya@big.example', name: 'Maya', state: 'connected' };
  const SAM: TargetAccount = { id: 'sam', network: 'mastodon', handle: 'sam@small.example', name: 'Sam', state: 'connected' };

  it('is no longer sent, and joins the left-out list by name in the check\'s words', () => {
    const plan = { targets: [MAYA, SAM, LINKED], left: [{ account: SKY, reason: 'Bluesky is 12 characters over, so this will not post there.' }] };
    const after = leftByApi(plan, [{ socialAccountId: 'maya', problem: 'daily_cap', until: null, reason: 'This Mastodon account has no posts left for that day. Choose another day.' }]);
    expect(after.targets).toEqual([SAM, LINKED]);
    expect(after.late.map((row) => row.account)).toEqual([MAYA]);
    expect(after.left.map((row) => row.reason)).toEqual([
      'Bluesky is 12 characters over, so this will not post there.',
      '@maya@big.example has no Mastodon posts left for that day, so this will not post there. Choose another day.',
    ]);
  });

  it('names the account a full plan month leaves out when another account on its network still goes', () => {
    const after = leftByApi({ targets: [MAYA, SAM], left: [] }, [{ socialAccountId: 'sam', problem: 'plan_used', until: null, reason: 'x' }]);
    expect(after.left[0]?.reason).toBe("Your plan does not cover more posts in this post's month, so @sam@small.example will not post this on Mastodon. Choose a later time.");
    // Both left out: the network, as before.
    const both = leftByApi({ targets: [MAYA, SAM], left: [] }, [{ socialAccountId: 'maya', problem: 'plan_used', until: null, reason: 'x' }, { socialAccountId: 'sam', problem: 'plan_used', until: null, reason: 'x' }]);
    expect(both.left.map((row) => row.reason)).toEqual(Array(2).fill("Your plan does not cover more posts in this post's month, so this will not post on Mastodon. Choose a later time."));
  });

  it('after Post now speaks of today, since no day was chosen', () => {
    const after = leftByApi({ targets: [MAYA], left: [] }, [{ socialAccountId: 'maya', problem: 'daily_cap', until: null, reason: 'x' }], true);
    expect(after.left[0]?.reason).toBe('@maya@big.example has no Mastodon posts left today, so this did not post there. Schedule it for another day.');
  });

  it("with the person's zone, says when posts come back in their time", () => {
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-11-26T18:00:00Z') };
    const after = leftByApi({ targets: [MAYA], left: [] }, [{ socialAccountId: 'maya', problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z', reason: 'x' }], true, when);
    expect(after.left[0]?.reason).toBe('@maya@big.example has no Mastodon posts left until today, 4:00 PM, so this did not post there. Schedule it for later.');
  });

  it('reads an answer from an older API, with no leftOut, as none left out; refuses a malformed one', () => {
    expect(isScheduled({ posts: [] })).toBe(true);
    expect(isScheduled({ posts: [], leftOut: [{ socialAccountId: 'maya', problem: 'daily_cap', until: null, reason: 'x' }] })).toBe(true);
    expect(isScheduled({ posts: [], leftOut: [{ socialAccountId: 'maya', problem: 'full', until: null, reason: 'x' }] })).toBe(false);
    expect(isScheduled({ posts: [], leftOut: 'none' })).toBe(false);
  });

  it('changes nothing when the API left none out, or names an account the press did not send', () => {
    const plan = { targets: [SAM], left: [] };
    expect(leftByApi(plan)).toEqual({ ...plan, late: [] });
    expect(leftByApi(plan, [{ socialAccountId: 'other', problem: 'daily_cap', until: null, reason: 'x' }])).toEqual({ ...plan, late: [] });
  });
});

describe('the main button names where it posts', () => {
  const button = (chosen: TargetAccount[], text: string, more: { connected?: number; now?: boolean; versions?: object; canConnect?: boolean } = {}) =>
    mainButton({ chosen, connected: more.connected ?? 2, draft: words(text, more.versions ?? {}), now: more.now ?? false, canConnect: more.canConnect });

  it('by the one count of networks, never naming more than one', () => {
    expect(button([SKY, LINKED], 'Hello')).toMatchObject({ label: 'Schedule on 2 networks', disabled: false, description: null });
    expect(button([LINKED], 'Hello', { now: true })).toMatchObject({ label: 'Post now on LinkedIn', disabled: false });
    // Two accounts on one network: one network.
    expect(button([SKY, SKY_2], 'Hello')).toMatchObject({ label: 'Schedule on Bluesky' });
    expect(targetNames([SKY, SKY_2, LINKED])).toBe('Bluesky (@me.bsky.social), Bluesky (@work.bsky.social) and LinkedIn');
  });

  it('only what fits, when something is left out', () => {
    expect(button([SKY, LINKED], 'x'.repeat(320))).toMatchObject({ label: 'Schedule on LinkedIn', disabled: false });
  });

  it('nothing fits: disabled, with the reason as its description', () => {
    expect(button([SKY], 'x'.repeat(320))).toEqual({ label: 'Schedule', disabled: true, description: 'Bluesky is 20 characters over, so this will not post there.', quiet: false, targets: [], testNetwork: false, connect: false, fixIn: null });
  });

  it('no words yet: names where it will post, waits quietly, and says why only to a screen reader and at a press', () => {
    expect(button([SKY, LINKED], '  ')).toEqual({ label: 'Schedule on 2 networks', disabled: true, description: 'Write something first.', quiet: true, targets: [], testNetwork: false, connect: false, fixIn: null });
  });

  it('no account chosen: "Choose where this posts" while one is connected, else the test network where none can be connected', () => {
    expect(button([], 'Hello')).toEqual({ label: 'Choose where this posts', disabled: true, description: null, quiet: false, targets: [], testNetwork: false, connect: false, fixIn: null });
    expect(button([], 'Hello', { connected: 0 })).toEqual({ label: 'Schedule', disabled: false, description: null, quiet: false, targets: [], testNetwork: true, connect: false, fixIn: null });
    expect(button([], 'Hello', { connected: 0, now: true })).toMatchObject({ label: 'Post now', testNetwork: true });
  });

  it('nothing connected where one can be: "Connect a social account", never the test network', () => {
    expect(button([], 'Hello', { connected: 0, canConnect: true })).toEqual({ label: 'Connect a social account', disabled: false, description: null, quiet: false, targets: [], testNetwork: false, connect: true, fixIn: null });
    // Connected accounts win: the person chooses among them.
    expect(button([], 'Hello', { connected: 1, canConnect: true })).toMatchObject({ label: 'Choose where this posts', connect: false });
  });
});

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

/** A saver that holds `start` until it is flushed, then `afterFlush`. */
function saver(start: Partial<Snapshot>, afterFlush: Partial<Snapshot> = {}) {
  let shown = { id: 'd1', exists: true, saveState: 'saved', revision: 3, text: 'Hello', versions: {}, posts: [], ...start } as Snapshot;
  const set: Post[][] = [];
  return {
    set,
    snapshot: () => shown,
    flush: vi.fn(async () => {
      shown = { ...shown, ...afterFlush };
    }),
    setPosts: (posts: readonly Post[]) => void set.push([...posts]),
  };
}

function setUp(schedule?: ActionApi['schedule']) {
  const calls: unknown[] = [];
  const deps: ActionDeps = {
    api: {
      schedule: schedule ?? vi.fn(async (draftId, input) => {
        calls.push({ draftId, ...input });
        const ids = 'socialAccountIds' in input ? input.socialAccountIds : [];
        return { posts: [SKY, SKY_2, LINKED].filter((account) => ids.includes(account.id)).map((account) => post(account)), existed: false };
      }),
    } as ActionApi,
    now: () => NOW,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
  };
  return { deps, calls };
}

describe('Schedule sends only what fits', () => {
  it('saves first, then sends the accounts whose words fit, and the answer replaces the posts shown', async () => {
    const { deps, calls } = setUp();
    const open = saver({ saveState: 'unsaved', text: 'x'.repeat(320) }, { saveState: 'saved', revision: 4 });
    const result = await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, LINKED], connected: 2 });
    expect(open.flush).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([{ draftId: 'd1', revision: 4, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['linked'] }]);
    expect(result).toMatchObject({ ok: true, value: { posts: [post(LINKED)], existed: false, left: [{ account: SKY, reason: 'Bluesky is 20 characters over, so this will not post there.' }] } });
    expect(open.set).toEqual([[post(LINKED)]]);
  });

  it('judges again from the words saved at the press: a version saved meanwhile puts its network back in', async () => {
    const { deps, calls } = setUp();
    const open = saver({ saveState: 'unsaved', text: 'x'.repeat(320) }, { saveState: 'saved', revision: 5, versions: { bluesky: 'short' } });
    await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, LINKED], connected: 2 });
    expect(calls).toEqual([{ draftId: 'd1', revision: 5, now: true, socialAccountIds: ['sky', 'linked'] }]);
  });

  describe('retry of a reviewed delivery', () => {
    const failed = post(SKY, { state: 'failed', problem: 'not_on_network' });
    const replacement = { ...failed, id: 'new-attempt' };

    it('refuses a replacement received while the confirmation is open', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [replacement] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY], connected: 1, shown: [SKY], retry: failed })).toEqual({
        ok: false, message: 'This post changed. Nothing new was posted. Check the post before trying again.',
      });
      expect(open.flush).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });

    it.each([
      ['replaced', [replacement]],
      ['removed', []],
      ['changed problem', [{ ...failed, problem: null }]],
      ['rescheduled', [post(SKY)]],
    ] as const)('refuses a delivery %s while saving', async (_, posts) => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', posts: [failed] }, { saveState: 'saved', revision: 4, posts: [...posts] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY], connected: 1, retry: failed })).toEqual({
        ok: false, message: 'This post changed. Nothing new was posted. Check the post before trying again.',
      });
      expect(calls).toEqual([]);
    });

    it('retries the same delivery after saving even when another account changes', async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', posts: [failed] }, { saveState: 'saved', revision: 4, posts: [post(LINKED), { ...failed }] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY], connected: 2, retry: failed })).toMatchObject({ ok: true });
      expect(calls).toEqual([{ draftId: 'd1', revision: 4, now: true, socialAccountIds: ['sky'], retryReview: {
        postId: failed.id, socialAccountId: SKY.id, network: failed.network, state: failed.state,
        problem: failed.problem, publishAt: failed.publishAt,
      } }]);
    });
  });

  describe('reviews of failed deliveries in a general confirmation', () => {
    const failed = post(SKY, { state: 'failed', problem: 'not_on_network' });
    const other = post(LINKED, { state: 'failed', problem: 'refused' });
    const review = (row: Post) => ({
      postId: row.id, socialAccountId: row.socialAccount?.id ?? null, network: row.network,
      state: row.state, problem: row.problem, publishAt: row.publishAt,
    });

    it.each([LATER, 'now'] as const)('sends the reviewed failures alongside fresh destinations on %s', async at => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [failed, other] }, { revision: 4, posts: [{ ...other }, { ...failed }] });
      const result = await scheduleWhatFits(deps, open, at, {
        chosen: [SKY, LINKED, SKY_2], connected: 3, shown: [SKY, LINKED, SKY_2], shownPosts: [failed, other],
      });
      expect(result.ok).toBe(true);
      expect(calls).toEqual([{
        draftId: 'd1', revision: 4, ...(at === 'now' ? { now: true } : { publishAt: new Date(at).toISOString() }),
        socialAccountIds: ['sky', 'linked', 'sky2'], failedReviews: [review(failed), review(other)],
      }]);
    });

    it('does not include a failed delivery excluded from the confirmation', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [failed] }, { posts: [{ ...failed, problem: 'refused' }] });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, LINKED], connected: 2, shown: [LINKED], shownPosts: [failed] })).toMatchObject({ ok: true });
      expect(calls).toEqual([{ draftId: 'd1', revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['linked'] }]);
    });

    it('sends the review for the test destination with a null account', async () => {
      const { deps, calls } = setUp();
      const test = post(null, { state: 'failed', problem: 'refused' });
      expect(await scheduleWhatFits(deps, saver({ posts: [test] }), LATER, { chosen: [], connected: 0 })).toMatchObject({ ok: true });
      expect(calls).toEqual([{
        draftId: 'd1', revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: null, failedReviews: [review(test)],
      }]);
    });

    it('refuses a failure that arrived after confirmation before saving', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [failed] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, LINKED], connected: 2, shown: [SKY, LINKED], shownPosts: [] })).toEqual({
        ok: false, message: 'This post changed. Nothing new was posted. Check the post before trying again.',
      });
      expect(open.flush).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });

    it.each([
      ['replaced', [{ ...failed, id: 'new-attempt' }]],
      ['removed', []],
      ['changed problem', [{ ...failed, problem: 'refused' }]],
      ['changed time', [{ ...failed, publishAt: new Date(LATER + 60_000).toISOString() }]],
      ['changed network', [{ ...failed, network: 'linkedin' }]],
      ['changed destination', [{ ...failed, socialAccount: SKY_2 }]],
      ['on hold', [{ ...failed, state: 'on_hold' }]],
      ['another failed destination', [failed, other]],
      ['duplicate delivery', [failed, { ...failed, id: 'other-row' }]],
    ] as const)('refuses a failed delivery %s during the save', async (_, posts) => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [failed] }, { posts: [...posts] });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, LINKED, SKY_2], connected: 3, shown: [SKY, LINKED, SKY_2], shownPosts: [failed] })).toEqual({
        ok: false, message: 'This post changed. Nothing was scheduled. Check the post before trying again.',
      });
      expect(calls).toEqual([]);
    });

    it('refuses a new failure during the save even when the confirmation showed fresh destinations', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [] }, { posts: [failed] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, LINKED], connected: 2, shown: [SKY, LINKED], shownPosts: [] })).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    });

    it('refuses a new test destination failure during the save', async () => {
      const { deps, calls } = setUp();
      const test = post(null, { state: 'failed', problem: 'refused' });
      const open = saver({ posts: [] }, { posts: [test] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [], connected: 0 })).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    });
  });

  describe('reviews of posts paused after recovery', () => {
    const paused = (account: PostSocialAccount, review: string | undefined) =>
      post(account, { state: 'on_hold', problem: 'posting_paused', restoreReview: review });

    it.each([LATER, 'now'] as const)('sends reviews for the paused posts on shown targets on %s even when the save returns them in another order', async at => {
      const { deps, calls } = setUp();
      const first = paused(SKY, 'sky-review');
      const second = paused(LINKED, 'linked-review');
      const other = paused(SKY_2, undefined);
      const open = saver({ saveState: 'unsaved', posts: [first, second, other] }, { saveState: 'saved', revision: 4, posts: [other, second, first] });
      const result = await scheduleWhatFits(deps, open, at, { chosen: [SKY, LINKED, SKY_2], connected: 3, shown: [SKY, LINKED] });
      expect(result.ok).toBe(true);
      expect(calls).toEqual([{
        draftId: 'd1', revision: 4, ...(at === 'now' ? { now: true } : { publishAt: new Date(at).toISOString() }),
        socialAccountIds: ['sky', 'linked'], restoreReviews: ['sky-review', 'linked-review'],
      }]);
    });

    it('does not adopt a new pause while the composer checks accounts before saving', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [paused(SKY, 'new-review')] });
      const result = await scheduleWhatFits(deps, open, 'now', { chosen: [SKY], connected: 1, shownPosts: [paused(SKY, 'shown-review')] });
      expect(result.ok).toBe(false);
      expect(open.flush).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });

    it('stops before saving when a chosen pause has no review', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [paused(SKY, undefined)] });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY], connected: 1 })).toEqual({
        ok: false, message: 'A post paused after recovery needs your review. Nothing was scheduled. Reload the page and check the post on its network before approving again.',
      });
      expect(open.flush).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });

    it.each([
      ['a newer review', [paused(SKY, 'new-review')]],
      ['a missing review', [paused(SKY, undefined)]],
      ['a disappeared pause', []],
      ['a replaced post', [{ ...paused(SKY, 'old-review'), id: 'replacement' }]],
      ['a changed destination', [paused(LINKED, 'old-review')]],
      ['an added pause', [paused(SKY, 'old-review'), paused(LINKED, 'another-review')]],
      ['a released pause', [post(SKY)]],
    ] as const)('refuses %s received while saving, even when another account can post', async (_, posts) => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', posts: [paused(SKY, 'old-review')] }, { saveState: 'saved', revision: 4, posts: [...posts] });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, LINKED], connected: 2 })).toMatchObject({
        ok: false, message: 'A post paused after recovery needs your review. Nothing was posted. Reload the page and check the post on its network before approving again.',
      });
      expect(calls).toEqual([]);
    });

    it('refuses a pause received while saving when no pause was previously shown', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [] }, { posts: [paused(SKY, 'new-review')] });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY], connected: 1 })).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    });

    it('requires a fresh press for a paused destination that only became eligible during the save', async () => {
      const { deps, calls } = setUp();
      const open = saver({ posts: [paused(SKY, 'old-review')], text: 'x'.repeat(320) }, { versions: { bluesky: 'short' } });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, LINKED], connected: 2 })).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    });
  });

  it("carries TikTok's consent to the API only when the press gives it", async () => {
    const { deps, calls } = setUp();
    const TT: TargetAccount = { id: 'tt', network: 'tiktok', handle: 'me', name: 'Me', state: 'connected' };
    const ready = { media: [{ id: 'p1', kind: 'image' as const, url: '/api/media/p1/file', description: '', contentType: 'image/jpeg', width: 1080, height: 1920, bytes: 200_000 }], networkDetails: { tiktok: { visibility: 'SELF_ONLY' as const, nicknameSeen: 'me', seenFor: ['tt'] } } };
    await scheduleWhatFits(deps, saver({ saveState: 'unsaved', ...ready }, { saveState: 'saved', revision: 6 }), LATER, { chosen: [TT], connected: 1, consent: ['tiktok'] });
    await scheduleWhatFits(deps, saver({ saveState: 'unsaved', ...ready }, { saveState: 'saved', revision: 7 }), LATER, { chosen: [TT], connected: 1 });
    // Never for a network the press does not send to.
    await scheduleWhatFits(deps, saver({ saveState: 'unsaved' }, { saveState: 'saved', revision: 8 }), LATER, { chosen: [SKY], connected: 1, consent: ['tiktok'] });
    expect(calls.map((call) => (call as { consent?: unknown }).consent)).toEqual([['tiktok'], undefined, undefined]);
  });

  describe('the accounts shown at confirmation', () => {
    const TT: TargetAccount = { id: 'tt', network: 'tiktok', handle: 'me', name: 'Me', state: 'connected' };
    const photo = { id: 'p1', kind: 'image' as const, url: '/api/media/p1/file', description: '', contentType: 'image/jpeg', width: 1080, height: 1920, bytes: 200_000 };
    const CHOSEN = { visibility: 'SELF_ONLY' as const, nicknameSeen: 'me', seenFor: ['tt'] };

    it('rechecks a TikTok read failure after saving and preserves the other confirmed destinations', async () => {
      const { deps, calls } = setUp();
      const message = 'Check your TikTok account again.';
      const issue = new Map([['tt', message]]);
      const ready = { media: [photo], networkDetails: { tiktok: CHOSEN } };
      const opening = saver({ ...ready, saveState: 'unsaved' }, { saveState: 'saved', revision: 8 });
      const issues = () => opening.snapshot().revision === 8 ? issue : new Map<string, string>();
      const blocked = await scheduleWhatFits(deps, opening, LATER, { chosen: [TT], shown: [TT], connected: 1, consent: ['tiktok'], tiktokIssues: issues });
      expect(blocked).toEqual({ ok: false, message: message + ' Nothing was scheduled.' });
      expect(calls).toEqual([]);
      await scheduleWhatFits(deps, saver(ready), LATER, { chosen: [SKY, TT], shown: [SKY], connected: 2, tiktokIssues: () => issue });
      expect(calls).toEqual([{ draftId: 'd1', revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['sky'] }]);
    });

    it("leaves TikTok out until who can see it is chosen: the others go without TikTok's consent, and TikTok alone answers TikTok's reason", async () => {
      const { deps, calls } = setUp();
      await scheduleWhatFits(deps, saver({ saveState: 'unsaved', media: [photo], networkDetails: {} }, { saveState: 'saved', revision: 8 }), LATER, { chosen: [SKY, TT], connected: 2, shown: [SKY], consent: ['tiktok'] });
      expect(calls).toEqual([{ draftId: 'd1', revision: 8, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['sky'] }]);
      expect(await scheduleWhatFits(deps, saver({ media: [photo], networkDetails: {} }), LATER, { chosen: [TT], connected: 1 })).toEqual({ ok: false, message: 'Choose who can see it on TikTok. Nothing was scheduled.' });
      expect(calls).toHaveLength(1);
    });

    it('sends Bluesky alone, as the check showed, when TikTok comes in while it saves: TikTok and its consent stay out', async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', media: [photo], networkDetails: {} }, { saveState: 'saved', revision: 9, networkDetails: { tiktok: CHOSEN } });
      await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, TT], connected: 2, shown: [SKY], consent: ['tiktok'] });
      expect(calls).toEqual([{ draftId: 'd1', revision: 9, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['sky'] }]);
    });

    it("Post now after a check that left TikTok out (the plan's monthly count): TikTok, ready now that the count is asked again, is not sent", async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', media: [photo], networkDetails: { tiktok: CHOSEN } }, { saveState: 'saved', revision: 13 });
      const first = await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, TT], connected: 2, shown: [SKY], consent: ['tiktok'] });
      expect(first.ok).toBe(true);
      // Pressed again, it sends the same: never "where this post goes changed" on every try.
      await scheduleWhatFits(deps, saver({ media: [photo], networkDetails: { tiktok: CHOSEN } }), 'now', { chosen: [SKY, TT], connected: 2, shown: [SKY] });
      expect(calls).toEqual([{ draftId: 'd1', revision: 13, now: true, socialAccountIds: ['sky'] }, { draftId: 'd1', revision: 3, now: true, socialAccountIds: ['sky'] }]);
    });

    it('sends nothing when an account the check showed going no longer goes (a word count changed while it saved)', async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved' }, { saveState: 'saved', revision: 14, text: 'x'.repeat(320) });
      expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY, LINKED], connected: 2, shown: [SKY, LINKED] })).toEqual({ ok: false, message: 'Where this post goes changed while it saved. Nothing was scheduled. Check where it goes, then try again.' });
      expect(calls).toEqual([]);
    });

    it('sends nothing when TikTok drops out while it saves, after a check that showed TikTok going', async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', media: [photo], networkDetails: { tiktok: CHOSEN } }, { saveState: 'saved', revision: 10, networkDetails: {} });
      expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, TT], connected: 2, shown: [SKY, TT], consent: ['tiktok'] })).toEqual({ ok: false, message: 'Where this post goes changed while it saved. Nothing was posted. Check where it goes, then try again.' });
      expect(calls).toEqual([]);
    });

    it('posts only to LinkedIn when the saved words also fit Bluesky after review', async () => {
      const { deps, calls } = setUp();
      const open = saver({ saveState: 'unsaved', text: 'x'.repeat(320) }, { saveState: 'saved', revision: 12, versions: { bluesky: 'short' } });
      const result = await scheduleWhatFits(deps, open, 'now', { chosen: [SKY, LINKED], connected: 2, shown: [LINKED] });
      expect(calls).toEqual([{ draftId: 'd1', revision: 12, now: true, socialAccountIds: ['linked'] }]);
      expect(result).toMatchObject({ ok: true, value: { targets: [LINKED], posts: [post(LINKED)] } });
    });

    it.each([
      ['Post now', 'now', LATER],
      ['Schedule at a different minute', LATER + 60_000, LATER],
      ['Schedule with a stale check', LATER, null],
      ['Schedule with the same check', LATER, LATER],
    ] as const)('keeps X out when only Telegram and Discord were reviewed for %s', async (_, at, checkedAt) => {
      const { deps, calls } = setUp();
      const telegram: TargetAccount = { ...SKY, id: 'channel', network: 'telegram' };
      const discord: TargetAccount = { ...SKY, id: 'server', network: 'discord' };
      const x: TargetAccount = { ...SKY, id: 'x', network: 'x' };
      const checked = [telegram, { ...x, leftOut: 'No X posts left for that day.' }, discord];
      const shown = whatFits(checked, words('Hello')).targets;
      const chosen = keepCheckAnswers([telegram, x, discord], checked, at, checkedAt);
      const result = await scheduleWhatFits(deps, saver({}), at, { chosen, connected: 3, shown });
      const when = at === 'now' ? { now: true } : { publishAt: new Date(at).toISOString() };
      expect(calls).toEqual([{ draftId: 'd1', revision: 3, ...when, socialAccountIds: ['channel', 'server'] }]);
      expect(result).toMatchObject({ ok: true, value: { targets: [telegram, discord] } });
    });

    it('requires a fresh review to include a second account on the same network', async () => {
      const { deps, calls } = setUp();
      const selected = { chosen: [SKY, SKY_2], connected: 2 };
      await scheduleWhatFits(deps, saver({}), LATER, { ...selected, shown: [SKY_2] });
      await scheduleWhatFits(deps, saver({}), LATER, { ...selected, shown: [SKY, SKY_2] });
      expect(calls).toMatchObject([{ socialAccountIds: ['sky2'] }, { socialAccountIds: ['sky', 'sky2'] }]);
    });

    it('sends nothing when the review listed no recipients', async () => {
      const { deps, calls } = setUp();
      expect(await scheduleWhatFits(deps, saver({}), 'now', { chosen: [SKY], connected: 1, shown: [] })).toMatchObject({ ok: false });
      expect(calls).toEqual([]);
    });

    it("sends TikTok's consent when the check showed TikTok going and it still goes", async () => {
      const { deps, calls } = setUp();
      await scheduleWhatFits(deps, saver({ saveState: 'unsaved', media: [photo], networkDetails: { tiktok: CHOSEN } }, { saveState: 'saved', revision: 11 }), LATER, { chosen: [SKY, TT], connected: 2, shown: [SKY, TT], consent: ['tiktok'] });
      expect(calls).toEqual([{ draftId: 'd1', revision: 11, publishAt: new Date(LATER).toISOString(), socialAccountIds: ['sky', 'tt'], consent: ['tiktok'] }]);
    });
  });

  it('sends nothing when nothing fits, in the API’s words', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleWhatFits(deps, saver({ text: 'x'.repeat(320) }), LATER, { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: 'Cut 20 characters to post this on Bluesky. Nothing was scheduled.' });
    expect(await scheduleWhatFits(deps, saver({ text: '' }), 'now', { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: 'Write something first. Nothing was posted.' });
    expect(calls).toEqual([]);
  });

  it('sends nothing when every chosen account already has a live post', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleWhatFits(deps, saver({ posts: [post(SKY)] }), LATER, { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: 'This post is already scheduled or posted on every account you chose. Nothing was changed.' });
    expect(calls).toEqual([]);
  });

  it('sends nothing when no account is chosen while one is connected', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleWhatFits(deps, saver({}), LATER, { chosen: [], connected: 1 })).toEqual({ ok: false, message: 'Choose where this posts. Nothing was scheduled.' });
    expect(calls).toEqual([]);
  });

  it('with no account connected, posts on the test network as today', async () => {
    const { deps, calls } = setUp(vi.fn(async () => ({ posts: [post(null)], existed: false })));
    const result = await scheduleWhatFits(deps, saver({}), LATER, { chosen: [], connected: 0 });
    expect(deps.api.schedule).toHaveBeenCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: null });
    expect(result).toMatchObject({ ok: true, value: { posts: [post(null)] } });
    void calls;
  });

  it('sends nothing when the save did not land, or the time is not one Builtiz can use', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleWhatFits(deps, saver({ saveState: 'unsaved' }, { saveState: 'failed' }), LATER, { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: "Builtiz couldn't save this draft, so nothing was scheduled. Try again." });
    expect(await scheduleWhatFits(deps, saver({}), NOW - 1, { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: 'That time has passed. Choose a later time.' });
    expect(calls).toEqual([]);
  });

  it.each(['now', LATER] as const)('asks the person to check Calendar when the reply is lost after sending (%s)', async (at) => {
    const schedule = vi.fn(async () => Promise.reject(new Error('Lost reply')));
    const { deps } = setUp(schedule);
    const result = await scheduleWhatFits(deps, saver({}), at, { chosen: [SKY], connected: 1 });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ ok: false, message: "Builtiz didn't confirm your request. Reload Calendar to check before trying again." });
  });

  it("shows the API's sentence when it refuses", async () => {
    const { deps } = setUp(vi.fn(async () => Promise.reject(new Refused('Cut 3 characters to post this on Bluesky. Nothing was scheduled.'))));
    expect(await scheduleWhatFits(deps, saver({}), LATER, { chosen: [SKY], connected: 1 })).toEqual({ ok: false, message: 'Cut 3 characters to post this on Bluesky. Nothing was scheduled.' });
  });
});

describe('"Add to this post" and "Try again"', () => {
  it('is offered on each chosen account that has no post yet, once the post has live posts', () => {
    expect(addToPostOffer([post(SKY)], [SKY, LINKED])).toEqual([LINKED]);
    expect(addToPostOffer([], [SKY, LINKED])).toEqual([]);
    // A failed post is not live: its account has "Try again" instead.
    expect(addToPostOffer([post(SKY), post(LINKED, { state: 'failed' })], [SKY, LINKED])).toEqual([]);
  });

  it('names the network to try again on', () => {
    expect(tryAgainLabel('linkedin')).toBe('Try again now on LinkedIn');
  });
});

describe('the message after a press on several accounts', () => {
  const ZONE = 'America/Los_Angeles';
  const NOW = Date.parse('2026-11-21T20:00:00Z');
  const AT = new Date(Date.parse('2026-11-22T17:00:00Z')).toISOString();
  it('names every network once, with one time', () => {
    expect(scheduledAllSentence([{ publishAt: AT, network: 'bluesky' }, { publishAt: AT, network: 'linkedin' }], ZONE, NOW)).toBe('Scheduled for Sun, Nov 22, 9:00 AM (Los Angeles time) on Bluesky and LinkedIn.');
  });
  it('says a post that went on hold apart', () => {
    expect(scheduledAllSentence([{ publishAt: AT, network: 'bluesky', state: 'scheduled' }, { publishAt: AT, network: 'linkedin', state: 'on_hold', problem: 'needs_reconnecting' }], ZONE, NOW)).toMatch(
      /^Scheduled for .* on Bluesky\. The LinkedIn post is on hold until you reconnect LinkedIn\. It then posts on /,
    );
  });
  it('counts down Post now for every network at once', () => {
    expect(postingSoonAllWords([{ network: 'bluesky' }, { network: 'linkedin' }])).toBe('Posting on Bluesky and LinkedIn in 15 seconds.');
    expect(postingSoonAllWords([{ network: 'bluesky' }, { network: 'linkedin', state: 'on_hold' }])).toBe('Posting on Bluesky in 15 seconds. The LinkedIn post is on hold until you reconnect.');
    expect(postingSoonAllWords([{ network: 'bluesky' }])).toBe('Posting on Bluesky in 15 seconds.');
  });
  it('knows which posts the press made', () => {
    const posts = [{ id: 'a', socialAccount: { id: 's1' } }, { id: 'b', socialAccount: { id: 's2' } }];
    expect(postsMade(posts, [{ id: 's2' }]).map((post) => post.id)).toEqual(['b']);
  });
});

describe('when "Add to this post" schedules', () => {
  const NOW = Date.parse('2026-11-21T20:00:00Z');
  it('at the post’s own time while it still waits, else now', () => {
    const at = new Date(NOW + 3_600_000).toISOString();
    expect(addToPostWhen([{ state: 'posted', publishAt: new Date(NOW - 60_000).toISOString() }, { state: 'scheduled', publishAt: at }], NOW)).toBe(Date.parse(at));
    expect(addToPostWhen([{ state: 'posted', publishAt: new Date(NOW - 60_000).toISOString() }], NOW)).toBe('now');
  });
});

describe('the line before the drop dialog’s press', () => {
  const sky = { id: 's', network: 'bluesky' as const, handle: 'me.bsky.social', name: '', state: 'connected' as const };
  const linked = { id: 'l', network: 'linkedin' as const, handle: '', name: 'Sam', state: 'needs_reconnecting' as const };
  it('names where it posts, and what waits for a reconnect', () => {
    expect(targetsLine([sky])).toBe('This will post on Bluesky.');
    expect(targetsLine([sky, linked])).toBe('This will post on Bluesky. LinkedIn needs reconnecting, so its post will wait on hold until you reconnect.');
  });
});

describe('a file still uploading', () => {
  it('the main button waits and says why, for Schedule and for Post now, and on the test network of a local build', () => {
    expect(mainButton({ chosen: [SKY, LINKED], connected: 2, draft: words('Hello'), now: false, uploading: 1 })).toMatchObject({ label: 'Schedule on 2 networks', disabled: true, description: 'Wait for 1 file to finish uploading.', quiet: false, targets: [] });
    expect(mainButton({ chosen: [SKY], connected: 1, draft: words('Hello'), now: true, uploading: 3 })).toMatchObject({ label: 'Post now on Bluesky', disabled: true, description: 'Wait for 3 files to finish uploading.', targets: [] });
    expect(mainButton({ chosen: [], connected: 0, draft: words('Hello'), now: false, uploading: 1 })).toMatchObject({ label: 'Schedule', disabled: true, description: 'Wait for 1 file to finish uploading.', testNetwork: false });
  });

  it('does not hide what comes first: choosing where it posts, or connecting an account', () => {
    expect(mainButton({ chosen: [], connected: 1, draft: words('Hello'), now: false, uploading: 1 })).toMatchObject({ label: 'Choose where this posts', disabled: true });
    expect(mainButton({ chosen: [], connected: 0, draft: words('Hello'), now: false, canConnect: true, uploading: 1 })).toMatchObject({ connect: true, disabled: false });
  });

  it('with none uploading the button is as before', () => {
    expect(mainButton({ chosen: [SKY], connected: 1, draft: words('Hello'), now: false, uploading: 0 })).toMatchObject({ label: 'Schedule on Bluesky', disabled: false, description: null });
  });

  it('a press is refused in words before anything is saved or sent, whatever pressed it', async () => {
    const { deps, calls } = setUp();
    const open = saver({ saveState: 'unsaved' }, { saveState: 'saved', revision: 4 });
    expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY], connected: 1, uploading: () => 1 })).toEqual({ ok: false, message: '1 file is still uploading. Nothing was scheduled. Wait for it to finish, then try again.' });
    expect(await scheduleWhatFits(deps, open, 'now', { chosen: [SKY], connected: 1, uploading: () => 2 })).toEqual({ ok: false, message: '2 files are still uploading. Nothing was posted. Wait for them to finish, then try again.' });
    expect(open.flush).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('a file added while the draft saved stops the press too', async () => {
    const { deps, calls } = setUp();
    let uploading = 0;
    const open = saver({});
    open.flush.mockImplementationOnce(async () => {
      uploading = 1;
    });
    expect(await scheduleWhatFits(deps, open, LATER, { chosen: [SKY], connected: 1, uploading: () => uploading })).toEqual({ ok: false, message: '1 file is still uploading. Nothing was scheduled. Wait for it to finish, then try again.' });
    expect(calls).toEqual([]);
  });

  it('with none uploading the press goes on', async () => {
    const { deps, calls } = setUp();
    expect((await scheduleWhatFits(deps, saver({}), LATER, { chosen: [SKY], connected: 1, uploading: () => 0 })).ok).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
