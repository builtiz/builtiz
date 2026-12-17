import type { Post, PostSummary } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { giveNewTimes, givenWords, MISSED_MAX, missedNotice, missedPosts, newTimesButton, nextOpenTime, NO_OPEN_TIME, NOTHING_MISSED, onHoldAgainWords, POSTS_NOT_READ, readToEnd, type MissedDeps } from './missed-posts';
import { DEFAULT_TIMES, LOOK_DAYS, TAKEN_WITHIN_MS } from './next-free-time';
import { NotThisAccount } from './owned-work';
import { addDays, fromLocal, toLocal } from './schedule-times';

const ZONE = 'America/Los_Angeles';
// Sat, Nov 21, 3:02 PM in Los Angeles.
const NOW = Date.parse('2026-11-21T23:02:00Z');
const MINUTE = 60_000;
const account = { id: 'sa-1', network: 'bluesky' as const, handle: 'demo.bsky.social', name: '', state: 'connected' as const };

const row = (id: string, minutesAgo: number, more: Partial<PostSummary> = {}): PostSummary => ({
  id,
  draftId: `d-${id}`,
  title: id,
  excerpt: '',
  state: 'on_hold',
  publishAt: new Date(NOW - minutesAgo * MINUTE).toISOString(),
  postedAt: null,
  network: 'bluesky',
  socialAccount: account,
  url: null,
  problem: 'needs_reconnecting',
  changed: false,
  scheduledBy: null,
  ...more,
});
const scheduled = (id: string, at: number): PostSummary => row(id, 0, { state: 'scheduled', publishAt: new Date(at).toISOString(), problem: null });

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

function setUp(rows: PostSummary[], more: Partial<MissedDeps> & { clock?: { now: number }; perCallMs?: number } = {}) {
  const clock = more.clock ?? { now: NOW };
  const sent: Array<{ draftId: string; revision: number; at: number; sentAt: number; socialAccountId: string | null }> = [];
  const placed: string[] = [];
  const deps: MissedDeps = {
    now: () => clock.now,
    zone: ZONE,
    stillTheirs: () => true,
    readPage: vi.fn(async () => ({ posts: [], next: null })),
    readUpcoming: vi.fn(async () => []),
    readDraft: vi.fn(async (draftId: string) => ({ revision: draftId.length })),
    schedule: vi.fn(async (draftId, input) => {
      if (!('publishAt' in input)) throw new Error('a time is always sent');
      sent.push({ draftId, revision: input.revision, at: Date.parse(input.publishAt), sentAt: clock.now, socialAccountId: "socialAccountId" in input ? input.socialAccountId : null });
      clock.now += more.perCallMs ?? 0;
      const post: Post = { ...row(`new-${draftId}`, 0, { state: 'scheduled', problem: null, publishAt: input.publishAt, draftId, socialAccount: 'socialAccountId' in input && input.socialAccountId ? { ...account, id: input.socialAccountId } : null }), text: 'Words' };
      return { posts: [post], existed: false };
    }),
    reviewAfter: () => undefined,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
    placed: (held, post) => void placed.push(`${held.id}>${post.id}`),
    ...more,
  };
  // The notice's press: exactly the rows given.
  return { deps, sent, placed, clock, scope: { posts: rows } };
}

describe('which posts missed their time', () => {
  it('are the posts on hold whose social account is connected, in the order of their original times', () => {
    const rows = [
      row('c', 10),
      row('waiting', 500, { socialAccount: { ...account, state: 'needs_reconnecting' } }),
      row('a', 300),
      scheduled('later', NOW + 60 * MINUTE),
      row('gone', 400, { socialAccount: { ...account, state: 'disconnected' } }),
      row('none', 400, { socialAccount: null }),
      row('failed', 400, { state: 'failed' }),
      row('b', 120),
    ];
    expect(missedPosts(rows).map((post) => post.id)).toEqual(['a', 'b', 'c']);
  });

  it('breaks a tie of times by the id, so the order is always the same', () => {
    expect(missedPosts([row('z', 60), row('m', 60), row('a', 60)]).map((post) => post.id)).toEqual(['a', 'm', 'z']);
    // A post held for a plan is never among them: a new time does not help it ("Give them new times" leaves it out).
    expect(missedPosts([row('a', 60), row('plan', 30, { network: 'x', socialAccount: { ...account, network: 'x' }, problem: 'needs_plan' })]).map((post) => post.id)).toEqual(['a']);
    // Nor one Builtiz paused after a restore: the person looks for each on its network first, so it gets no time in a batch.
    expect(missedPosts([row('a', 60), row('paused', 30, { problem: 'posting_paused' })]).map((post) => post.id)).toEqual(['a']);
    // Nor a TikTok post held until the person changes something (its choices, its video, the account's privacy): a new
    // time alone would hold it again. A temporary TikTok limit also needs individual review.
    const tiktok = { ...account, network: 'tiktok' as const };
    const held = (id: string, problem: PostSummary['problem']) => row(id, 30, { network: 'tiktok', socialAccount: tiktok, problem });
    expect(missedPosts([row('a', 60), held('choice', 'network_choice_changed'), held('long', 'video_too_long'), held('public', 'account_not_private'), held('later', 'cannot_post_now')]).map((post) => post.id)).toEqual(['a']);
  });

  it('leaves future holds and TikTok consent to individual review, including after reconnect', async () => {
    const posts = [
      row('later', -1),
      row('consent', 10, { network: 'tiktok', socialAccount: { ...account, network: 'tiktok' } }),
      row('due', 0),
    ];
    expect(missedPosts(posts, NOW).map(post => post.id)).toEqual(['due']);
    const { deps, sent } = setUp(posts, { readPage: vi.fn(async () => ({ posts, next: null })) });
    await giveNewTimes(deps, { accountId: account.id });
    expect(sent.map(call => call.draftId)).toEqual(['d-due']);
  });

  it('only counts known connection holds, even when a newer server adds a reason', () => {
    const posts = ['needs_reconnecting', 'disconnected', 'account_cannot_post', null, 'new_reason'].map((problem, i) =>
      row(String(i), 60, { problem: problem as PostSummary['problem'] }),
    );
    expect(missedNotice(posts, false)?.posts.map(post => post.id)).toEqual(['0', '1', '2']);
  });
});

describe('the notice at the top of the Scheduled list', () => {
  it('is not there while no post missed its time', () => {
    expect(missedNotice([], false)).toBeNull();
    expect(missedNotice([scheduled('s', NOW + MINUTE), row('w', 5, { socialAccount: { ...account, state: 'needs_reconnecting' } })], false)).toBeNull();
  });

  it('says how many, whether anything was posted, and names its one button', () => {
    expect(missedNotice([row('a', 5)], false)).toMatchObject({ words: '1 post missed its time. Nothing was posted.', button: 'Give it a new time', count: 1 });
    expect(missedNotice([row('a', 5), row('b', 6), row('c', 7), scheduled('s', NOW + MINUTE)], false)).toMatchObject({ words: '3 posts missed their times. Nothing was posted.', button: 'Give them new times', count: 3 });
  });

  it('is not shown while a search narrows the list', () => {
    expect(missedNotice([row('a', 5), row('b', 6)], true)).toBeNull();
  });

  it('counts the missed posts in the rows held, and its press sends exactly those, reading no more pages', async () => {
    // The first page is held, and more pages exist: the notice counts what is held.
    const held = [row('a', 300), scheduled('s', NOW + 600 * MINUTE), row('b', 200), row('c', 100)];
    const notice = missedNotice(held, false)!;
    expect(notice.count).toBe(3);
    const { deps, sent } = setUp(held, { readPage: vi.fn(async () => ({ posts: [row('later', 50)], next: null })) });
    const result = await giveNewTimes(deps, { posts: notice.posts });
    expect(deps.readPage).not.toHaveBeenCalled();
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b', 'd-c']);
    expect(sent).toHaveLength(notice.count);
    expect(result).toMatchObject({ kind: 'given', total: notice.count });
    // More rows read later (the person scrolls) are counted then.
    expect(missedNotice([...held, row('later', 50)], false)!.count).toBe(4);
  });

  it('names the same button after a reconnect', () => {
    expect(newTimesButton(1)).toBe('Give it a new time');
    expect(newTimesButton(4)).toBe('Give them new times');
    for (const label of [newTimesButton(1), newTimesButton(4)]) expect(label.length).toBeLessThanOrEqual(24);
  });
});

describe('the next open time for one more post', () => {
  it('is the next posting time with no post near it', () => {
    // 5:00 PM today is the first default time at least 10 minutes ahead.
    const five = fromLocal({ date: '2026-11-21', time: '17:00' }, ZONE)!;
    expect(nextOpenTime(NOW, ZONE, [])).toBe(five);
    expect(nextOpenTime(NOW, ZONE, [five])).toBe(fromLocal({ date: '2026-11-22', time: '09:00' }, ZONE));
  });

  it('is none when every time of the next 30 days is taken', () => {
    const today = toLocal(NOW, ZONE).date;
    const all: number[] = [];
    for (let day = 0; day <= LOOK_DAYS; day += 1) for (const time of DEFAULT_TIMES) all.push(fromLocal({ date: addDays(today, day), time }, ZONE)!);
    expect(nextOpenTime(NOW, ZONE, all)).toBeNull();
    expect(nextOpenTime(NOW, ZONE, all.slice(0, -1))).toBe(all.at(-1));
  });
});

describe('reading the Scheduled list to its end', () => {
  const page = (ids: string[], next: string | null) => ({ posts: ids.map((id) => ({ id })), next });

  it('uses the rows held when they are the whole list, with no request', async () => {
    const readPage = vi.fn();
    expect(await readToEnd(page(['a', 'b'], null), readPage)).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(readPage).not.toHaveBeenCalled();
  });

  it('reads the pages after the rows held, each once, and never lists a row twice', async () => {
    const readPage = vi.fn(async (after: string | null) => (after === 'm1' ? page(['b', 'c'], 'm2') : page(['d'], null)));
    expect((await readToEnd(page(['a', 'b'], 'm1'), readPage)).map((row) => row.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(readPage.mock.calls).toEqual([['m1'], ['m2']]);
  });

  it('starts from the first page when nothing is held', async () => {
    const readPage = vi.fn(async (after: string | null) => (after === null ? page(['a'], 'm1') : page(['b'], null)));
    expect((await readToEnd(null, readPage)).map((row) => row.id)).toEqual(['a', 'b']);
    expect(readPage.mock.calls).toEqual([[null], ['m1']]);
  });

  it(`stops at ${MISSED_MAX} posts`, async () => {
    let read = 0;
    const readPage = vi.fn(async () => {
      const ids = Array.from({ length: 50 }, () => `p${read++}`);
      return page(ids, 'more');
    });
    expect(await readToEnd(null, readPage)).toHaveLength(MISSED_MAX);
    expect(readPage).toHaveBeenCalledTimes(4);
  });
});

describe('one press for missed posts', () => {
  it('sends nothing when no post missed its time', async () => {
    const { deps, scope, sent } = setUp([scheduled('s', NOW + 90 * MINUTE)]);
    expect(await giveNewTimes(deps, scope)).toEqual({ kind: 'given', total: 0, scheduled: [], refusal: null });
    expect(sent).toEqual([]);
    expect(deps.readDraft).not.toHaveBeenCalled();
    expect(deps.readUpcoming).not.toHaveBeenCalled();
  });

  it('schedules them one at a time in the order of their original times, each on its own account at its draft’s saved revision', async () => {
    const other = { ...account, id: 'sa-2' };
    const { deps, scope, sent, placed } = setUp([row('late', 10), row('early', 600, { socialAccount: other }), row('mid', 60)]);
    const result = await giveNewTimes(deps, scope);
    expect(result).toMatchObject({ kind: 'given', total: 3, refusal: null });
    expect(sent.map((call) => call.draftId)).toEqual(['d-early', 'd-mid', 'd-late']);
    expect(sent.map((call) => call.socialAccountId)).toEqual(['sa-2', 'sa-1', 'sa-1']);
    expect(sent.map((call) => call.revision)).toEqual(['d-early'.length, 'd-mid'.length, 'd-late'.length]);
    expect(placed).toEqual(['early>new-d-early', 'mid>new-d-mid', 'late>new-d-late']);
    // The earliest original time gets the earliest new time.
    expect([...sent].sort((a, b) => a.at - b.at)).toEqual(sent);
  });

  it('hands out times that never collide: not with each other, and not with posts already scheduled', async () => {
    const five = fromLocal({ date: '2026-11-21', time: '17:00' }, ZONE)!;
    const nine = fromLocal({ date: '2026-11-22', time: '09:00' }, ZONE)!;
    const rows = Array.from({ length: 12 }, (_, index) => row(`p${String(index).padStart(2, '0')}`, 600 - index));
    // One post sits on 5:00 PM today, one 10 minutes before 9:00 AM tomorrow, and a failed one at 12:30 PM takes nothing.
    const half = fromLocal({ date: '2026-11-22', time: '12:30' }, ZONE)!;
    const { deps, scope, sent } = setUp(rows, { readUpcoming: vi.fn(async () => [scheduled('s1', five), scheduled('s2', nine - 10 * MINUTE), row('f', 0, { state: 'failed', publishAt: new Date(half).toISOString() })]) });
    await giveNewTimes(deps, scope);
    const times = sent.map((call) => call.at);
    expect(new Set(times).size).toBe(12);
    for (const [index, at] of times.entries()) {
      for (const other of [...times.slice(0, index), five, nine - 10 * MINUTE]) expect(Math.abs(other - at)).toBeGreaterThanOrEqual(TAKEN_WITHIN_MS);
    }
    expect(times[0]).toBe(half);
    // The range asked for is today and the 30 days after it.
    const [from, to] = (deps.readUpcoming as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(toLocal(from as number, ZONE)).toEqual({ date: '2026-11-21', time: '00:00' });
    expect((to as number) - (from as number)).toBeGreaterThanOrEqual(LOOK_DAYS * 24 * 60 * MINUTE);
  });

  it('never hands out a time in the past or under a minute ahead, also when the calls are slow', async () => {
    // 4:45 PM: 5:00 PM is 15 minutes ahead at the press, and each call takes 6 minutes.
    const clock = { now: Date.parse('2026-11-22T00:45:00Z') };
    const { deps, scope, sent } = setUp([row('a', 300), row('b', 200), row('c', 100), row('d', 50)], { clock, perCallMs: 6 * MINUTE });
    await giveNewTimes(deps, scope);
    expect(sent).toHaveLength(4);
    for (const call of sent) expect(call.at - call.sentAt).toBeGreaterThanOrEqual(MINUTE);
    expect(new Set(sent.map((call) => call.at)).size).toBe(4);
    // The second post no longer got 5:00 PM today plus something near: 5:00 PM was taken by the first.
    expect(sent[0]!.at).toBe(fromLocal({ date: '2026-11-21', time: '17:00' }, ZONE));
    expect(sent[1]!.at).toBe(fromLocal({ date: '2026-11-22', time: '09:00' }, ZONE));
  });

  it('stops at the first refusal and reports how many were scheduled', async () => {
    const { deps, scope, sent, placed } = setUp([row('a', 300), row('b', 200), row('c', 100), row('d', 50)]);
    const schedule = deps.schedule;
    deps.schedule = vi.fn(async (draftId, input) => {
      if (draftId === 'd-c') throw new Refused('Cut 4 characters to post this on Bluesky.');
      return schedule(draftId, input);
    });
    const result = await giveNewTimes(deps, scope);
    expect(result).toMatchObject({ kind: 'given', total: 4, refusal: 'Cut 4 characters to post this on Bluesky.' });
    expect(result.kind === 'given' ? result.scheduled.map((post) => post.draftId) : []).toEqual(['d-a', 'd-b']);
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b']);
    expect(placed).toHaveLength(2);
    // The post after the refused one was never tried.
    expect(deps.readDraft).toHaveBeenCalledTimes(3);
    expect(givenWords(result as never, ZONE, NOW)).toEqual({ words: '2 of 4 posts are scheduled again. Open the others to schedule them.', refusal: 'Cut 4 characters to post this on Bluesky.' });
  });

  it('stops before scheduling when the first draft cannot be read', async () => {
    const unread = setUp([row('a', 300), row('b', 200)], { readDraft: vi.fn(async () => Promise.reject(new Error('offline'))) });
    expect(await giveNewTimes(unread.deps, unread.scope)).toEqual({ kind: 'given', total: 2, scheduled: [], refusal: "Builtiz couldn't read this draft." });
    expect(unread.sent).toEqual([]);
  });

  it('keeps earlier confirmations when the next draft cannot be read', async () => {
    const { deps, scope, sent } = setUp([row('a', 300), row('b', 200), row('c', 100)]);
    vi.mocked(deps.readDraft).mockResolvedValueOnce({ revision: 1 }).mockRejectedValueOnce(new Error('offline'));
    const result = await giveNewTimes(deps, scope);
    expect(sent.map(call => call.draftId)).toEqual(['d-a']);
    expect(givenWords(result as never, ZONE, NOW)).toEqual({
      words: '1 of 3 posts is scheduled again. Open the others to schedule them.',
      refusal: "Builtiz couldn't read this draft.",
    });
  });

  it.each(['lost', 'empty', 'other account'])('stops after a submitted request with no usable reply (%s)', async answer => {
    const { deps, scope, sent, placed } = setUp([row('a', 300), row('b', 200), row('c', 100)]);
    const schedule = deps.schedule;
    deps.schedule = async (draftId, input) => {
      const result = await schedule(draftId, input);
      if (draftId !== 'd-b') return result;
      if (answer === 'lost') throw new Error('offline');
      return { posts: answer === 'empty' ? [] : [{ ...result.posts[0]!, socialAccount: { ...account, id: 'another' } }], existed: false };
    };
    const result = await giveNewTimes(deps, scope);
    expect(sent.map(call => call.draftId)).toEqual(['d-a', 'd-b']);
    expect(placed).toEqual(['a>new-d-a']);
    expect(deps.readDraft).toHaveBeenCalledTimes(2);
    expect(givenWords(result as never, ZONE, NOW)).toEqual({
      words: null,
      refusal: "1 of 3 posts is scheduled again. Builtiz didn't confirm the next request. Check Calendar before scheduling any more.",
    });
  });

  it('stops when the next 30 days have no open time left', async () => {
    const today = toLocal(NOW, ZONE).date;
    const all: PostSummary[] = [];
    for (let day = 0; day <= LOOK_DAYS; day += 1) for (const time of DEFAULT_TIMES) all.push(scheduled(`s${day}${time}`, fromLocal({ date: addDays(today, day), time }, ZONE)!));
    const { deps, scope, sent } = setUp([row('a', 300), row('b', 200)], { readUpcoming: vi.fn(async () => all.slice(0, -1)) });
    const result = await giveNewTimes(deps, scope);
    expect(result).toMatchObject({ kind: 'given', total: 2, refusal: NO_OPEN_TIME });
    expect(sent).toHaveLength(1);
  });

  it('sends nothing when the posts or the times taken cannot be read', async () => {
    const noList = setUp([], { readPage: vi.fn(async () => Promise.reject(new Error('offline'))) });
    expect(await giveNewTimes(noList.deps, { accountId: 'sa-1' })).toEqual({ kind: 'not_read', words: POSTS_NOT_READ });
    const noTimes = setUp([row('a', 300)], { readUpcoming: vi.fn(async () => Promise.reject(new Error('offline'))) });
    expect(await giveNewTimes(noTimes.deps, noTimes.scope)).toEqual({ kind: 'not_read', words: POSTS_NOT_READ });
    expect(noTimes.sent).toEqual([]);
    expect(noTimes.deps.readDraft).not.toHaveBeenCalled();
  });

  it('after a reconnect, acts only on the missed posts of the social account just reconnected, read from the first page', async () => {
    const other = { ...account, id: 'sa-2' };
    const { deps, sent } = setUp([], {
      readPage: vi.fn(async (after: string | null) =>
        after === null ? { posts: [row('a', 300), row('x', 250, { socialAccount: other }), scheduled('s', NOW + 600 * MINUTE)], next: 'm1' } : { posts: [row('y', 220, { socialAccount: other }), row('b', 200)], next: null },
      ),
    });
    const result = await giveNewTimes(deps, { accountId: 'sa-1' });
    expect(deps.readPage).toHaveBeenNthCalledWith(1, null);
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b']);
    expect(sent.every((call) => call.socialAccountId === 'sa-1')).toBe(true);
    expect(result).toMatchObject({ kind: 'given', total: 2 });
  });

  it.each([
    ['posting', null, 'is posting now'],
    ['posted', null, 'was already posted'],
    ['checking', 'unclear', ''],
    ['checking', null, 'is still being checked'],
    ['failed', 'refused', 'failed'],
    ['on_hold', 'posting_paused', 'is on hold'],
    ['on_hold', 'needs_plan', 'is on hold'],
    ['on_hold', 'needs_reconnecting', 'is on hold'], // The account is connected again.
  ] as const)('stops for review when the current post is %s (%s), keeping earlier confirmations', async (state, problem, status) => {
    const { deps, scope, sent, placed } = setUp([row('a', 300), row('b', 200), row('c', 100)]);
    const schedule = deps.schedule;
    deps.schedule = async (draftId, input) => {
      const answer = await schedule(draftId, input);
      if (draftId !== 'd-b') return answer;
      return { existed: true, posts: [{ ...answer.posts[0]!, state, problem }] };
    };
    const result = await giveNewTimes(deps, scope);
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b']);
    expect(placed).toEqual(['a>new-d-a', 'b>new-d-b']);
    expect(givenWords(result as never, ZONE, NOW)).toEqual({
      words: null,
      refusal: problem === 'unclear'
        ? "1 of 3 posts is scheduled again. Builtiz couldn't confirm your post. Check Bluesky before trying again. We left the rest unchanged."
        : `1 of 3 posts is scheduled again. Your Bluesky post ${status}. Check Calendar for details. We left the rest unchanged.`,
    });
  });

  it('stops when the API answers a post on hold (its account needs reconnecting again), and does not count it as scheduled', async () => {
    const { deps, scope, sent, placed } = setUp([row('a', 300), row('b', 200), row('c', 100), row('d', 50)]);
    const schedule = deps.schedule;
    deps.schedule = vi.fn(async (draftId, input) => {
      const answer = await schedule(draftId, input);
      return draftId === 'd-c' ? { ...answer, posts: answer.posts.map((post) => ({ ...post, state: 'on_hold' as const, problem: 'needs_reconnecting' as const, socialAccount: { ...account, state: 'needs_reconnecting' as const } })) } : answer;
    });
    const result = await giveNewTimes(deps, scope);
    expect(result).toMatchObject({ kind: 'given', total: 4, refusal: null, onHold: 'bluesky' });
    expect(result.kind === 'given' ? result.scheduled.map((post) => post.draftId) : []).toEqual(['d-a', 'd-b']);
    // The post after it was never sent; the one on hold enters the lists as it is now.
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b', 'd-c']);
    expect(placed).toEqual(['a>new-d-a', 'b>new-d-b', 'c>new-d-c']);
    const said = givenWords(result as never, ZONE, NOW);
    expect(said).toEqual({ words: null, refusal: '2 of 4 posts are scheduled again. Bluesky needs reconnecting, so the others wait on hold.' });
    expect(said.refusal).not.toContain('The first posts on');
  });
});

describe('the account the press belongs to', () => {
  it('sends nothing when another account is signed in already', async () => {
    const { deps, scope, sent } = setUp([row('a', 300)], { stillTheirs: () => false });
    expect(await giveNewTimes(deps, scope)).toEqual({ kind: 'not_theirs' });
    expect(sent).toEqual([]);
    expect(deps.readDraft).not.toHaveBeenCalled();
  });

  it('stops when another account signs in while it runs: nothing more is sent, and the answer on its way enters no list', async () => {
    let signedIn = true;
    const { deps, scope, sent, placed } = setUp([row('a', 300), row('b', 200), row('c', 100)], { stillTheirs: () => signedIn });
    const schedule = deps.schedule;
    deps.schedule = vi.fn(async (draftId, input) => {
      const answer = await schedule(draftId, input);
      // The other account signs in while the second call is on its way.
      if (draftId === 'd-b') signedIn = false;
      return answer;
    });
    expect(await giveNewTimes(deps, scope)).toEqual({ kind: 'not_theirs' });
    expect(sent.map((call) => call.draftId)).toEqual(['d-a', 'd-b']);
    expect(placed).toEqual(['a>new-d-a']);
  });

  it('stops when a bound call refuses for another account, and shows no refusal', async () => {
    const { deps, scope, placed } = setUp([row('a', 300), row('b', 200)], { readDraft: vi.fn(async () => Promise.reject(new NotThisAccount())) });
    expect(await giveNewTimes(deps, scope)).toEqual({ kind: 'not_theirs' });
    expect(placed).toEqual([]);
  });

  it('stops when the account changes while the list is being read', async () => {
    let signedIn = true;
    const { deps, sent } = setUp([], {
      stillTheirs: () => signedIn,
      readPage: vi.fn(async () => {
        signedIn = false;
        return { posts: [row('a', 300)], next: null };
      }),
    });
    expect(await giveNewTimes(deps, { accountId: 'sa-1' })).toEqual({ kind: 'not_theirs' });
    expect(sent).toEqual([]);
  });
});

describe('what is said after the press', () => {
  const post = (at: string): Post => ({ ...row('n', 0, { state: 'scheduled', publishAt: at }), text: '' });
  const first = '2026-11-22T01:00:00Z';
  const second = '2026-11-22T17:00:00Z';

  it('says the one post and its time, with the city', () => {
    expect(givenWords({ kind: 'given', total: 1, scheduled: [post(first)], refusal: null }, ZONE, NOW)).toEqual({ words: '1 post is scheduled again. It posts on Sat, Nov 21, 5:00 PM (Los Angeles time).', refusal: null });
  });

  it('says how many and when the first posts', () => {
    expect(givenWords({ kind: 'given', total: 3, scheduled: [post(second), post(first), post(second)], refusal: null }, ZONE, NOW)).toEqual({
      words: '3 posts are scheduled again. The first posts on Sat, Nov 21, 5:00 PM (Los Angeles time).',
      refusal: null,
    });
  });

  it('says k of n when it stopped part-way, as whole sentences, with the refusal beside it', () => {
    const refusal = 'Write something first. Nothing was scheduled.';
    expect(givenWords({ kind: 'given', total: 5, scheduled: [post(first), post(second)], refusal }, ZONE, NOW).words).toBe('2 of 5 posts are scheduled again. Open the others to schedule them.');
    expect(givenWords({ kind: 'given', total: 5, scheduled: [post(first)], refusal }, ZONE, NOW).words).toBe('1 of 5 posts is scheduled again. Open the others to schedule them.');
    expect(givenWords({ kind: 'given', total: 3, scheduled: [post(first), post(second)], refusal }, ZONE, NOW).words).toBe('2 of 3 posts are scheduled again. Open the other to schedule it.');
    expect(givenWords({ kind: 'given', total: 2, scheduled: [post(first)], refusal }, ZONE, NOW)).toEqual({ words: '1 of 2 posts is scheduled again. Open the other to schedule it.', refusal });
  });

  it('says only the refusal when none was scheduled, and only that nothing was read when nothing was', () => {
    expect(givenWords({ kind: 'given', total: 2, scheduled: [], refusal: 'Bluesky refused this.' }, ZONE, NOW)).toEqual({ words: null, refusal: 'Bluesky refused this.' });
    expect(givenWords({ kind: 'not_read', words: POSTS_NOT_READ }, ZONE, NOW)).toEqual({ words: null, refusal: POSTS_NOT_READ });
    expect(givenWords({ kind: 'given', total: 0, scheduled: [], refusal: null }, ZONE, NOW)).toEqual({ words: NOTHING_MISSED, refusal: null });
  });

  it('says it as whole sentences when the social account needs reconnecting again part-way', () => {
    expect(onHoldAgainWords(2, 4, 'bluesky')).toBe('2 of 4 posts are scheduled again. Bluesky needs reconnecting, so the others wait on hold.');
    expect(onHoldAgainWords(1, 4, 'bluesky')).toBe('1 of 4 posts is scheduled again. Bluesky needs reconnecting, so the others wait on hold.');
    expect(onHoldAgainWords(2, 3, 'bluesky')).toBe('2 of 3 posts are scheduled again. Bluesky needs reconnecting, so the other waits on hold.');
    expect(onHoldAgainWords(0, 3, 'bluesky')).toBe('Bluesky needs reconnecting, so the posts wait on hold. Nothing was posted.');
    expect(onHoldAgainWords(0, 1, 'bluesky')).toBe('Bluesky needs reconnecting, so the post waits on hold. Nothing was posted.');
    expect(givenWords({ kind: 'given', total: 2, scheduled: [], refusal: null, onHold: 'bluesky' }, ZONE, NOW)).toEqual({ words: null, refusal: 'Bluesky needs reconnecting, so the posts wait on hold. Nothing was posted.' });
  });
});
