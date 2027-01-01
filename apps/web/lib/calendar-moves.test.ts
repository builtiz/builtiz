import type { Draft, Post, PostSummary } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createMoveGuard, droppedPlan, droppedWords, guardedMove, movePost, NO_ANSWER, readDroppedDraft, scheduleDropped, STILL_MOVING, targetsChanged, undoMove, type MoveScreen } from './calendar-moves';
import type { ActionApi, ActionDeps } from './schedule-actions';
import { TIME_PASSED } from './schedule-times';

const NOW = Date.parse('2026-11-23T17:00:00Z');
const OLD = Date.parse('2026-11-24T17:00:00Z');
const NEW = Date.parse('2026-11-25T17:00:00Z');

const row: PostSummary = { id: 'p1', draftId: 'd1', title: '', excerpt: 'Hi', state: 'scheduled', publishAt: new Date(OLD).toISOString(), postedAt: null, network: 'test', socialAccount: null, url: null, problem: null, changed: false, scheduledBy: null };
const post = (more: Partial<Post> = {}): Post => ({ id: 'p1', draftId: 'd1', title: '', text: 'Hi', state: 'scheduled', publishAt: new Date(NEW).toISOString(), postedAt: null, network: 'test', socialAccount: null, url: null, problem: null, changed: false, scheduledBy: null, ...more });
const draft = (more: Partial<Draft> = {}): Draft => ({ id: 'd2', title: 'T', text: 'Words', revision: 4, createdAt: '', updatedAt: '', versions: {}, socialAccountIds: [], posts: [], ...more });

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

function deps(api: Partial<ActionApi> = {}): ActionDeps {
  return {
    api: {
      schedule: vi.fn(async () => ({ posts: [post()], existed: false })),
      update: vi.fn(),
      changeTime: vi.fn(async (_id: string, at: string) => post({ publishAt: at })),
      cancel: vi.fn(),
      restore: vi.fn(),
      ...api,
    } as ActionApi,
    now: () => NOW,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
  };
}

function screen(now: PostSummary | null | undefined = row) {
  const shown: string[] = [];
  const s: MoveScreen & { invalidate: ReturnType<typeof vi.fn<() => void>>; shown: string[]; goneIds: string[] } = {
    shown,
    goneIds: [],
    show: (r) => void shown.push(`${r.state} ${r.publishAt}`),
    gone: (id) => void s.goneIds.push(id),
    reread: vi.fn(async () => now),
    invalidate: vi.fn<() => void>(),
  };
  return s;
}
const at = (t: number, state = 'scheduled') => `${state} ${new Date(t).toISOString()}`;

describe('moving a post on the Calendar', () => {
  it('shows it at the new time at once, then sends Change time once', async () => {
    const s = screen();
    const d = deps();
    const result = await movePost(d, s, row, NEW);
    expect(s.shown).toEqual([at(NEW)]);
    expect(d.api.changeTime).toHaveBeenCalledTimes(1);
    expect(d.api.changeTime).toHaveBeenCalledWith('p1', new Date(NEW).toISOString(), { network: 'test', ifPublishAt: row.publishAt, ifSocialAccountId: null });
    expect(result).toEqual({ ok: true, value: post() });
    expect(s.reread).not.toHaveBeenCalled();
  });

  it('after a refusal shows the post as it is now, not the copy the drag began with', async () => {
    const s = screen({ ...row, state: 'posting' });
    const d = deps({ changeTime: vi.fn(async () => Promise.reject(new Refused('Builtiz is posting this now. Nothing was changed.'))) });
    const result = await movePost(d, s, row, NEW);
    expect(s.shown).toEqual([at(NEW), at(OLD, 'posting')]);
    expect(result).toEqual({ ok: false, message: 'Builtiz is posting this now. Nothing was changed.' });
  });

  it('a post moved to drafts elsewhere leaves the Calendar after the refusal', async () => {
    const s = screen(null);
    await movePost(deps({ changeTime: vi.fn(async () => Promise.reject(new Refused('Gone.'))) }), s, row, NEW);
    expect(s.goneIds).toEqual(['p1']);
  });

  it('when it cannot be read again, it goes back where it was, with a plain sentence', async () => {
    const s = screen(undefined);
    const result = await movePost(deps({ changeTime: vi.fn(async () => Promise.reject(new Error('offline'))) }), s, row, NEW);
    expect(s.shown.at(-1)).toBe(at(OLD));
    expect(result).toEqual({ ok: false, message: NO_ANSWER });
    expect(s.invalidate).toHaveBeenCalledOnce();
  });

  it('rechecks cached ranges after a lost reply even if the post could be read', async () => {
    const s = screen(row);
    await movePost(deps({ changeTime: vi.fn(async () => Promise.reject(new Error('offline'))) }), s, row, NEW);
    expect(s.invalidate).toHaveBeenCalledOnce();
  });

  it('refuses a time that has passed before anything moves or is sent', async () => {
    const s = screen();
    const d = deps();
    expect(await movePost(d, s, row, NOW - 1)).toEqual({ ok: false, message: TIME_PASSED });
    expect(s.shown).toEqual([]);
    expect(d.api.changeTime).not.toHaveBeenCalled();
  });
});

describe('overlapping moves and Undo', () => {
  it('sends one move per post at a time: a second drag while the first is on its way is not sent', () => {
    const guard = createMoveGuard();
    expect(guard.begin('p1')).toBe(true);
    expect(guard.begin('p1')).toBe(false);
    expect(guard.begin('p2')).toBe(true);
    guard.end('p1');
    expect(guard.begin('p1')).toBe(true);
  });

  it('a drag or Change time while the same post is still moving is not sent', async () => {
    const guard = createMoveGuard();
    let answer!: (post: Post) => void;
    const d = deps({ changeTime: vi.fn(() => new Promise<Post>((resolve) => (answer = resolve))) });
    const first = guardedMove(d, guard, screen(), row, NEW);
    expect(await guardedMove(d, guard, screen(), row, NEW + 3_600_000)).toEqual({ ok: false, message: STILL_MOVING });
    expect(d.api.changeTime).toHaveBeenCalledTimes(1);
    // It sends the time on screen, so a move made meanwhile in another tab is not overwritten.
    expect(d.api.changeTime).toHaveBeenCalledWith('p1', new Date(NEW).toISOString(), { network: 'test', ifPublishAt: row.publishAt, ifSocialAccountId: null });
    answer(post());
    expect((await first).ok).toBe(true);
    expect(guard.busy('p1')).toBe(false);
  });
});

describe('Undo of a move', () => {
  const moved: PostSummary = { ...row, publishAt: new Date(NEW).toISOString() };

  it('puts it back only from the time the move set, in one request', async () => {
    const d = deps();
    const result = await undoMove(d, createMoveGuard(), screen(), moved, row.publishAt);
    expect(d.api.changeTime).toHaveBeenCalledTimes(1);
    expect(d.api.changeTime).toHaveBeenCalledWith('p1', row.publishAt, { network: 'test', ifPublishAt: moved.publishAt, ifSocialAccountId: null });
    expect(result.ok).toBe(true);
  });

  it('after a newer change elsewhere it changes nothing, says the API sentence, and offers Undo no more', async () => {
    const s = screen({ ...row, publishAt: new Date(NEW + 7_200_000).toISOString() });
    const d = deps({ changeTime: vi.fn(async () => Promise.reject(new Refused("This post's time changed somewhere else. Nothing was changed."))) });
    const result = await undoMove(d, createMoveGuard(), s, moved, row.publishAt);
    expect(result).toEqual({ ok: false, message: "This post's time changed somewhere else. Nothing was changed.", keepUndo: false });
    // The card shows where the post really is now.
    expect(s.shown.at(-1)).toBe(at(NEW + 7_200_000));
  });

  it('when nothing answers, it asks the person to check the post before another move', async () => {
    const result = await undoMove(deps({ changeTime: vi.fn(async () => Promise.reject(new Error('offline'))) }), createMoveGuard(), screen(undefined), moved, row.publishAt);
    expect(result).toEqual({ ok: false, message: NO_ANSWER, keepUndo: false });
  });

  it('is not sent while the post is still moving', async () => {
    const guard = createMoveGuard();
    guard.begin('p1');
    const d = deps();
    expect(await undoMove(d, guard, screen(), moved, row.publishAt)).toEqual({ ok: false, message: STILL_MOVING, keepUndo: true });
    expect(d.api.changeTime).not.toHaveBeenCalled();
  });
});

describe('a draft dropped on the Calendar', () => {
  const SKY = { id: 'sa-1', network: 'bluesky' as const, handle: 'me.bsky.social', name: '', state: 'connected' as const };
  const LINKED = { id: 'sa-2', network: 'linkedin' as const, handle: '', name: 'Sam', state: 'connected' as const };
  const shown = (more = {}) => ({ id: 'd2', title: 'T', text: 'Words', versions: {}, revision: 4, chosen: [] as (typeof SKY | typeof LINKED)[], connected: 0, ...more });

  it('sends what was typed first, then reads it, so the press approves the save the dialog shows', async () => {
    const order: string[] = [];
    const result = await readDroppedDraft(
      async (id) => (order.push(`read ${id}`), draft()),
      async (id) => void order.push(`flush ${id}`),
      'd2',
    );
    expect(order).toEqual(['flush d2', 'read d2']);
    expect(result).toEqual({ ok: true, value: shown() });
  });

  it('refuses words that cannot be posted, no account chosen, and a draft already scheduled; the draft is offered to open where opening it fixes it', async () => {
    const flush = async () => undefined;
    expect(await readDroppedDraft(async () => draft({ text: '  ' }), flush, 'd2')).toEqual({ ok: false, message: 'Write something first. Nothing was scheduled.', opens: true });
    // No set on the draft and none kept in this browser (a new draft starts on none, 15 Dec): never a dead end.
    expect(await readDroppedDraft(async () => draft(), flush, 'd2', () => ({ chosen: [], connected: 1 }))).toEqual({ ok: false, message: 'Choose where this posts. Nothing was scheduled.', opens: true });
    expect(await readDroppedDraft(async () => draft({ text: 'x'.repeat(301) }), flush, 'd2', () => ({ chosen: [SKY], connected: 1 }))).toEqual({ ok: false, message: 'Cut 1 character to post this on Bluesky. Nothing was scheduled.', opens: true });
    expect(await readDroppedDraft(async () => draft({ posts: [post()] }), flush, 'd2')).toEqual({ ok: false, message: 'This draft is already scheduled. Nothing was changed.' });
    expect(await readDroppedDraft(async () => Promise.reject(new Error('offline')), flush, 'd2')).toEqual({ ok: false, message: "Builtiz couldn't open this draft. Nothing was scheduled. Try again." });
  });

  it('a TikTok draft dropped on the Calendar says TikTok is scheduled only from the post itself, as the API does', async () => {
    const flush = async () => undefined;
    const TT = { id: 'sa-9', network: 'tiktok' as const, handle: 'me', name: '', state: 'connected' as const };
    const photo = { id: 'p1', kind: 'image' as const, url: '/api/media/p1/file', description: '', contentType: 'image/jpeg', width: 1080, height: 1920, bytes: 200_000 };
    const sentence = "Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown. Nothing was scheduled. Open the post in Builtiz and schedule it there.";
    // With or without its choices made: the Calendar never shows TikTok's declaration, so the API refuses it.
    for (const tiktok of [undefined, { visibility: 'SELF_ONLY' as const, nicknameSeen: 'me', seenFor: ['sa-9'] }]) {
      const ready = draft({ media: [photo], networkDetails: tiktok ? { tiktok } : {} } as Partial<Draft>);
      expect(await readDroppedDraft(async () => ready, flush, 'd2', () => ({ chosen: [TT], connected: 1 }))).toEqual({ ok: false, message: sentence, opens: true });
    }
    // Beside another network: the other goes, and TikTok is left out in the same words.
    const both = await readDroppedDraft(async () => draft(), flush, 'd2', () => ({ chosen: [SKY, TT], connected: 2 }));
    expect(both.ok).toBe(true);
    if (!both.ok) return;
    expect(droppedPlan(both.value)).toEqual({ targets: [SKY], left: [{ account: TT, reason: "Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown." }], testNetwork: false, blocked: false });
  });

  it("a YouTube draft dropped without its title says YouTube's own reason, never \"Write something first.\"", async () => {
    const YT = { id: 'sa-8', network: 'youtube' as const, handle: 'me', name: '', state: 'connected' as const };
    const video = { id: 'v1', kind: 'video' as const, url: '/api/media/v1/file', description: '', contentType: 'video/mp4', width: 1080, height: 1920, bytes: 2_000_000, durationMs: 20_000 };
    const result = await readDroppedDraft(async () => draft({ media: [video], networkDetails: {} } as Partial<Draft>), async () => undefined, 'd2', () => ({ chosen: [YT], connected: 1 }));
    expect(result).toEqual({ ok: false, message: 'YouTube needs a title for the video. Nothing was scheduled.', opens: true });
  });

  it('offers a draft that fits some of its networks, and names what is left out', async () => {
    const result = await readDroppedDraft(async () => draft({ text: 'x'.repeat(301) }), async () => undefined, 'd2', () => ({ chosen: [SKY, LINKED], connected: 2 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(droppedPlan(result.value)).toEqual({ targets: [LINKED], left: [{ account: SKY, reason: 'Bluesky is 1 character over, so this will not post there.' }], testNetwork: false, blocked: false });
  });

  it('when every chosen account is over its limit, nothing can be scheduled: the dialog says why instead of offering the press', () => {
    const plan = droppedPlan(shown({ chosen: [SKY], connected: 1, text: 'x'.repeat(301) }));
    expect(plan).toEqual({ targets: [], left: [{ account: SKY, reason: 'Bluesky is 1 character over, so this will not post there.' }], testNetwork: false, blocked: true });
    expect(droppedPlan(shown()).blocked).toBe(false);
  });

  it('shows the words each network will post: the shared words, and each network that has its own', () => {
    // The test network, or every network on the shared words: the shared words alone.
    expect(droppedWords(shown(), [])).toEqual({ shared: 'Words', own: [] });
    expect(droppedWords(shown({ chosen: [SKY] }), [SKY])).toEqual({ shared: 'Words', own: [] });
    // LinkedIn has its own words: both, since Bluesky posts the shared ones.
    const both = shown({ chosen: [SKY, LINKED], versions: { linkedin: 'Longer words' } });
    expect(droppedWords(both, [SKY, LINKED])).toEqual({ shared: 'Words', own: [{ network: 'linkedin', text: 'Longer words' }] });
    // Only LinkedIn, with its own words: the shared words are not posted anywhere, so they are not shown.
    expect(droppedWords(both, [LINKED])).toEqual({ shared: null, own: [{ network: 'linkedin', text: 'Longer words' }] });
  });

  it('schedules the revision the dialog showed, on what fits, and shows the API sentence when it changed elsewhere', async () => {
    const d = deps();
    await scheduleDropped(d, shown(), NEW);
    // The test network is named, as null: the place is never left out.
    expect(d.api.schedule).toHaveBeenLastCalledWith('d2', { revision: 4, publishAt: new Date(NEW).toISOString(), socialAccountId: null });
    await scheduleDropped(d, shown({ chosen: [SKY, LINKED], connected: 2, text: 'x'.repeat(301) }), NEW);
    expect(d.api.schedule).toHaveBeenLastCalledWith('d2', { revision: 4, publishAt: new Date(NEW).toISOString(), socialAccountIds: ['sa-2'] });
    const changed = deps({ schedule: vi.fn(async () => Promise.reject(new Refused('This draft was changed somewhere else. Nothing was scheduled.'))) });
    expect(await scheduleDropped(changed, shown(), NEW)).toEqual({ ok: false, message: 'This draft was changed somewhere else. Nothing was scheduled.' });
    expect(await scheduleDropped(d, shown(), NOW)).toEqual({ ok: false, message: TIME_PASSED });
  });

  it.each(['lost', 'empty'])('asks the person to check Calendar after a drop when the reply is %s', async (reply) => {
    const schedule = vi.fn(async () => {
      if (reply === 'lost') throw new Error('Lost reply');
      return { posts: [], existed: false };
    });
    const result = await scheduleDropped(deps({ schedule }), shown(), NEW);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ ok: false, message: "Builtiz didn't confirm your request. Reload Calendar to check before trying again." });
  });

  it('a refusal reads the social accounts again, so the dialog names where the draft goes now', async () => {
    const CHANGED = 'Your social accounts changed. Nothing was scheduled. Check where this post goes, then try again.';
    const reread = vi.fn();
    const refusing = { ...deps({ schedule: vi.fn(async () => Promise.reject(new Refused(CHANGED))) }), scheduleRefused: reread };
    expect(await scheduleDropped(refusing, shown(), NEW)).toEqual({ ok: false, message: CHANGED });
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it('knows when the accounts a press would send to changed since the dialog named them', () => {
    expect(targetsChanged([SKY], [SKY])).toBe(false);
    expect(targetsChanged([SKY], [{ ...SKY, state: 'needs_reconnecting' }])).toBe(true);
    expect(targetsChanged([SKY], [SKY, LINKED])).toBe(true);
  });
});

describe('a move whose answer arrives after another account signed in', () => {
  it('puts nothing back on screen after a refusal: one account’s post never enters another’s Calendar', async () => {
    let signedIn = 'acc-1';
    let refuse: (problem: Error) => void = () => undefined;
    const s = screen(row);
    s.stillTheirs = () => signedIn === 'acc-1';
    const moving = movePost(deps({ changeTime: () => new Promise<Post>((_resolve, reject) => void (refuse = reject)) }), s, row, NEW);
    expect(s.shown).toEqual([at(NEW)]);
    signedIn = 'acc-2';
    refuse(new Refused('Builtiz is posting this now. Nothing was changed.'));
    expect(await moving).toEqual({ ok: false, message: 'Builtiz is posting this now. Nothing was changed.' });
    expect(s.shown).toEqual([at(NEW)]);
    expect(s.goneIds).toEqual([]);
    expect(s.reread).not.toHaveBeenCalled();
  });

  it('puts nothing back when the account changed while the post was read again', async () => {
    let signedIn = 'acc-1';
    const s = screen(row);
    s.stillTheirs = () => signedIn === 'acc-1';
    s.reread = vi.fn(async () => {
      signedIn = 'acc-2';
      return null;
    });
    const result = await movePost(deps({ changeTime: async () => Promise.reject(new Refused('Too late.')) }), s, row, NEW);
    expect(result).toEqual({ ok: false, message: 'Too late.' });
    expect(s.shown).toEqual([at(NEW)]);
    expect(s.goneIds).toEqual([]);
  });

  it('shows and sends nothing when the account already changed', async () => {
    const s = screen(row);
    s.stillTheirs = () => false;
    const d = deps();
    expect(await movePost(d, s, row, NEW)).toEqual({ ok: false, message: NO_ANSWER });
    expect(s.shown).toEqual([]);
    expect(d.api.changeTime).not.toHaveBeenCalled();
  });
});

it('a Calendar drag sends the reviewed account and time and refuses a stale move without retrying', async () => {
  const first: PostSummary = { ...row, network: 'bluesky', socialAccount: { id: 'first', network: 'bluesky', handle: 'a', name: '', state: 'connected' } };
  const current = { ...first, socialAccount: { ...first.socialAccount!, id: 'second' } };
  const d = deps({ changeTime: vi.fn(async () => Promise.reject(new Refused('The account changed.'))) });
  const s = screen(current);
  s.show = vi.fn();
  expect(await guardedMove(d, createMoveGuard(), s, first, NEW)).toEqual({ ok: false, message: 'The account changed.' });
  expect(d.api.changeTime).toHaveBeenCalledExactlyOnceWith('p1', new Date(NEW).toISOString(), { network: 'bluesky', ifPublishAt: row.publishAt, ifSocialAccountId: 'first' });
  expect(s.show).toHaveBeenLastCalledWith(current);
});
