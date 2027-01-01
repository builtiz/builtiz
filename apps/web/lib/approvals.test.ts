import type { ApprovalDraft, AttachedMedia, Post, ScheduledOne, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { approvalBatch, laterBatchWords, approvalChanges, schedulingReceipt, reviewTimes, changedListWords, newestDrafts, approvalAccounts, emptyWords, rowState, ownWordsHint, rowChips, rowFix, videoLength, listBehind, pressPlan, rowsOut, fileName, filesLabel, oneNotReady, draftName, leftOutWords, needsNext, rowNeeds, shownChoices, TIKTOK_FROM_THE_POST, approveItems, approveLabel, keptKey, moreWords, readKept, writeKept, NO_ACCOUNT, NO_TIME, nothingReady, approvalUndoNotice, postsBack, postsMade, resultWords, rowProblem, startingAt, undoneWords } from './approvals';

const NOW = Date.parse('2026-12-04T17:00:00Z');
const Z = 'America/New_York';
const NOW_ISO = '2026-12-05T17:00:00.000Z';
const draft = (id: string, more: Partial<ApprovalDraft> = {}): ApprovalDraft => ({
  id,
  title: '',
  excerpt: 'Shipped it',
  text: 'Shipped it',
  versions: {},
  revision: 2,
  socialAccountIds: ['s1'],
  proposedPublishAt: null,
  writtenBy: 'Claude',
  createdAt: '2026-12-04T16:00:00.000Z',
  ...more,
});

describe('identifying drafts in Approvals', () => {
  it('keeps other arrivals, edits, account changes and proposals out of a background refresh after Undo', () => {
    const reviewed = [draft('old')];
    const restore = new Set(['returned']);
    const changed = (rows: ApprovalDraft[]) => approvalChanges(reviewed, rows, restore);
    expect(changed([...reviewed, draft('returned')])).toBe(false);
    expect(changed([...reviewed, draft('new')])).toBe(true);
    expect(changed([draft('old', { revision: 3 })])).toBe(true);
    expect(changed([draft('old', { socialAccountIds: ['s2'] })])).toBe(true);
    expect(changed([draft('old', { proposedPublishAt: NOW_ISO })])).toBe(true);
    expect(changed([])).toBe(true);
  });

  it('sorts by creation, never by a proposed time, with stable ties and unknown times last', () => {
    const rows = [draft('old', { proposedPublishAt: NOW_ISO }), draft('unknown', { createdAt: '' }),
      draft('a', { createdAt: '2026-12-04T16:00:05Z' }), draft('b', { createdAt: '2026-12-04T16:00:05Z' })];
    const ordered = newestDrafts(rows);
    expect(ordered.map(row => row.id)).toEqual(['a', 'b', 'old', 'unknown']);
    expect(rows[0]!.id).toBe('old');
    const times = new Map(rows.map(row => [row.id, NOW + 3_600_000]));
    expect(approveItems(ordered, times, new Set(['b']), NOW).map(item => item.id)).toEqual(['a', 'old', 'unknown']);
  });

  it('describes the count change without claiming which drafts arrived', () => {
    expect(changedListWords(4, 2)).toBe('2 more drafts are waiting.');
    expect(changedListWords(2, 1)).toBe('1 more draft is waiting.');
    expect(changedListWords(1, 2)).toBe('The list of drafts has changed.');
  });
});

describe('the time a row starts with', () => {
  it('rereads proposals on refresh, including a removed time, while keeping an explicit choice', () => {
    const picked = NOW + 3_600_000;
    const chosen = new Map([['manual', picked]]);
    const rows = ['manual', 'suggested', 'removed'].map(id => draft(id, { proposedPublishAt: NOW_ISO }));
    expect([...reviewTimes(rows, chosen, NOW).values()]).toEqual([picked, Date.parse(NOW_ISO), Date.parse(NOW_ISO)]);
    const changed = rows.map(row => ({ ...row, proposedPublishAt: row.id === 'removed' ? null : new Date(picked + 60_000).toISOString() }));
    expect([...reviewTimes(changed, chosen, NOW).values()]).toEqual([picked, picked + 60_000, null]);
  });

  it('is the proposed time while it is far enough ahead, else none', () => {
    expect(startingAt(draft('a', { proposedPublishAt: '2026-12-05T09:00:00.000Z' }), NOW)).toBe(Date.parse('2026-12-05T09:00:00.000Z'));
    expect(startingAt(draft('a', { proposedPublishAt: '2026-12-04T16:59:00.000Z' }), NOW)).toBeNull();
    // Just inside the 2 minutes Builtiz needs: offered empty, not refused later.
    expect(startingAt(draft('a', { proposedPublishAt: new Date(NOW + 119_000).toISOString() }), NOW)).toBeNull();
    expect(startingAt(draft('a', { proposedPublishAt: new Date(NOW + 120_000).toISOString() }), NOW)).toBe(NOW + 120_000);
    expect(startingAt(draft('a'), NOW)).toBeNull();
  });
});

describe('Approve all', () => {
  it('treats missing, repeated or unrelated scheduling results as unconfirmed', () => {
    const asked = [{ id: 'a' }, { id: 'b' }];
    const a = { id: 'a', outcome: 'refused', reason: 'Time passed.' };
    const b = { id: 'b', outcome: 'already', state: 'scheduled', publishAt: NOW_ISO, leftOut: [] };
    expect(schedulingReceipt({ results: [a, b] }, asked)).toBe(true);
    for (const results of [[], [a], [a, a], [a, { ...b, id: 'c' }], [a, { ...b, outcome: 'scheduled', posts: [] }]]) {
      expect(schedulingReceipt({ results }, asked)).toBe(false);
    }
  });

  it('sends each row that can go, in order, and leaves out skipped rows and rows that need the person', () => {
    const rows = [draft('a'), draft('b'), draft('c', { socialAccountIds: [] }), draft('d')];
    const at = NOW + 3_600_000;
    const times = new Map<string, number | null>([['a', at], ['b', at], ['c', at], ['d', null]]);
    expect(approveItems(rows, times, new Set(['b']), NOW)).toEqual([{ id: 'a', revision: 2, publishAt: new Date(at).toISOString(), socialAccountIds: ['s1'] }]);
    expect(rowProblem(rows[2]!, at, NOW)).toBe(NO_ACCOUNT);
    expect(rowProblem(rows[3]!, null, NOW)).toBe(NO_TIME);
    expect(rowProblem(rows[0]!, NOW - 1, NOW)).toMatch(/passed/);
  });

  it('keeps each group press at 50 drafts and leaves the remaining ready rows in order', () => {
    const rows = Array.from({ length: 52 }, (_, i) => draft(String(i)));
    const times = new Map(rows.map(row => [row.id, NOW + 3_600_000]));
    const eligible = pressPlan(rows, times, new Set(['1']), NOW, new Map(), new Map()).ready;
    expect(eligible).toHaveLength(51);
    expect(approvalBatch(eligible.slice(0, 50))).toEqual(eligible.slice(0, 50));
    const batch = approvalBatch(eligible);
    expect(batch).toEqual(eligible.slice(0, 50));
    expect(batch[0]?.id).toBe('0');
    expect(batch[1]?.id).toBe('2');
    expect(eligible.slice(batch.length).map(item => item.id)).toEqual(['51']);
    expect(approveLabel(batch.length, rows.length)).toBe('Approve & schedule 50');
    expect(laterBatchWords(1)).toBe('1 other ready draft stays for a later batch.');
    expect(laterBatchWords(2)).toBe('2 other ready drafts stay for a later batch.');
    expect(laterBatchWords(0)).toBe('');
  });

  it('limits the group to 250 possible Undo targets, including a draft with many social accounts', () => {
    const accounts = (count: number) => Array.from({ length: count }, (_, i) => `account-${i}`);
    const rows = [...Array.from({ length: 5 }, (_, i) => draft(String(i), { socialAccountIds: accounts(50) })), draft('next')];
    const times = new Map(rows.map(row => [row.id, NOW + 3_600_000]));
    const ready = pressPlan(rows, times, new Set(), NOW, new Map(), new Map()).ready;
    const batch = approvalBatch(ready);
    expect(batch.map(item => item.id)).toEqual(['0', '1', '2', '3', '4']);
    expect(ready.slice(batch.length).map(item => item.id)).toEqual(['next']);
    const receipt: ScheduledOne[] = batch.map(item => ({
      id: item.id,
      outcome: 'scheduled',
      posts: item.socialAccountIds.map(id => ({ id: `${item.id}-${id}`, state: 'scheduled' }) as Post),
      leftOut: [],
    }));
    const undo = postsMade(receipt);
    expect(undo).toHaveLength(250);
    expect(new Set(undo.map(post => post.draftId))).toEqual(new Set(batch.map(item => item.id)));
    expect(new Set(undo.map(post => post.id)).size).toBe(250);

    // Do not pass over the next unreviewed row to squeeze a smaller one into this press.
    const nearlyFull = ready.map(item => item.id === '3' ? { ...item, socialAccountIds: accounts(49) } : item);
    expect(approvalBatch(nearlyFull)).toEqual(nearlyFull); // 249 + 1 exactly.
    const tooLarge = nearlyFull.map(item => item.id === 'next' ? { ...item, socialAccountIds: accounts(2) } : item);
    const last = { ...tooLarge[5]!, id: 'last', socialAccountIds: accounts(1) };
    expect(approvalBatch([...tooLarge, last])).toEqual(tooLarge.slice(0, 5)); // 249 + 2 crosses the cap even though the last draft could fit.

  });

  it('does not replace a row whose time passed with another row from a later batch', () => {
    const rows = Array.from({ length: 51 }, (_, i) => draft(String(i)));
    const times = new Map(rows.map(row => [row.id, NOW + 3_600_000]));
    times.set('0', NOW + 120_000);
    const reviewed = approvalBatch(pressPlan(rows, times, new Set(), NOW, new Map(), new Map()).ready);
    const pressed = pressPlan(rows, times, new Set(), NOW + 1, new Map(), new Map()).ready;
    expect(pressed.map(item => item.id)).not.toContain('0');
    expect(pressed.map(item => item.id)).toContain('50');
    expect(approvalBatch(pressed, new Set(reviewed.map(item => item.id)))).toEqual(reviewed.slice(1));
  });

  it('leaves out a row refused at the last press, and keeps the choices for the tab, for its own account only', () => {
    const at = NOW + 3_600_000;
    expect(approveItems([draft('a')], new Map([['a', at]]), new Set(), NOW, new Set(['a']))).toEqual([]);
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    writeKept(storage, 'acc-1', { chosenTimes: [['a', at]], skipped: ['c'] });
    expect(readKept(storage, 'acc-1')).toEqual({ chosenTimes: [['a', at]], skipped: ['c'] });
    expect(readKept(storage, 'acc-2')).toEqual({ chosenTimes: [], skipped: [] });
    kept.set(keptKey('legacy'), JSON.stringify({ times: [['a', at]], skipped: ['c'] }));
    expect(readKept(storage, 'legacy')).toEqual({ chosenTimes: [], skipped: ['c'] });
    kept.set(keptKey('acc-3'), '{"chosenTimes":[["a","x"]],"skipped":[1]}');
    expect(readKept(storage, 'acc-3')).toEqual({ chosenTimes: [], skipped: [] });
    expect(readKept(null, 'acc-1')).toEqual({ chosenTimes: [], skipped: [] });
  });

  it('names its button and says why a press did nothing', () => {
    expect(approveLabel(1, 1)).toBe('Approve & schedule 1');
    expect(approveLabel(30, 30)).toBe('Approve & schedule all 30');
    expect(approveLabel(2, 2)).toBe('Approve & schedule both');
    expect(approveLabel(2, 5)).toBe('Approve & schedule 2');
    expect(approveLabel(0, 5)).toBe('Approve & schedule');
    expect(moreWords(1)).toBe('1 older draft is waiting. It will appear as you finish reviewing these drafts.');
    expect(nothingReady({ ready: 2, skipped: 2, needing: 0, out: 0 })).toBe('You skipped every draft. Nothing was scheduled.');
    expect(nothingReady({ ready: 0, skipped: 0, needing: 2, out: 0 })).toBe('Choose a time and where each post goes first. Nothing was scheduled.');
    expect(nothingReady({ ready: 0, skipped: 0, needing: 2, out: 2 })).toBe('Each draft left needs a change first. Its reason is under it. Nothing was scheduled.');
  });

  it('says how many were scheduled and how many need the person', () => {
    const post = (id: string, state: Post['state'] = 'scheduled') => ({ id, state }) as Post;
    const done: ScheduledOne = { id: 'a', outcome: 'scheduled', posts: [post('p1'), post('p2', 'posted')], leftOut: [] };
    const refused: ScheduledOne = { id: 'b', outcome: 'refused', reason: 'No.' };
    expect(resultWords([done], Z, NOW)).toBe('Scheduled 1 post.');
    expect(resultWords([done, done, refused], Z, NOW)).toBe('Scheduled 2 posts. 1 post needs you.');
    expect(resultWords([refused, refused], Z, NOW)).toBe('Nothing was scheduled. 2 posts need you.');
    expect(postsMade([done, refused])).toEqual([{ id: 'p1', draftId: 'a', keepsOthers: false }]);
    expect(undoneWords(3, 0)).toBe('Moved 3 posts back. They wait here again.');
    expect(undoneWords(1, 1)).toBe('Moved 1 post back. 1 post was not fully moved back. Check its status before trying again.');
    expect(undoneWords(0, 2)).toBe('2 posts were not fully moved back. Check their status before trying again.');
    const held: ScheduledOne = { id: 'c', outcome: 'scheduled', posts: [post('p4', 'on_hold')], leftOut: [] };
    const left: ScheduledOne = { id: 'd', outcome: 'scheduled', posts: [post('p5')], leftOut: [{ socialAccountId: 's', problem: 'day_full', until: null, reason: 'This X account has no posts left for that day. Choose another day.' } as ScheduledOne extends { leftOut: Array<infer L> } ? L : never] };
    expect(resultWords([held, left], Z, NOW)).toBe('Scheduled 2 posts. 1 post is on hold until you reconnect its social account. This X account has no posts left for that day. Choose another day.');
  });

  it('says a draft scheduled before the press (another tab, an assistant) as its post stands, and keeps it out of the Undo', () => {
    const post = (id: string) => ({ id, state: 'scheduled' }) as Post;
    const done: ScheduledOne = { id: 'a', outcome: 'scheduled', posts: [post('p1')], leftOut: [] };
    const already = (state: Post['state'], publishAt: string | null = null): ScheduledOne => ({ id: 'b', outcome: 'already', state, publishAt, leftOut: [] });
    expect(resultWords([already('scheduled', '2026-12-09T15:00:00.000Z')], Z, NOW)).toBe('1 post was already scheduled for Wed, Dec 9, 10:00 AM, so nothing was changed.');
    // On hold: its time may have passed, so none is said.
    expect(resultWords([already('on_hold')], Z, NOW)).toBe('1 post was already scheduled and is on hold until you reconnect its social account, so nothing was changed.');
    expect(resultWords([already('posting')], Z, NOW)).toBe('1 post was already posting, so nothing was changed.');
    expect(resultWords([already('checking')], Z, NOW)).toBe('1 post was already posting, so nothing was changed.');
    expect(resultWords([already('posted')], Z, NOW)).toBe('1 post was already posted, so nothing was changed.');
    expect(resultWords([done, already('posted'), already('scheduled', NOW_ISO)], Z, NOW)).toBe('Scheduled 1 post. 2 posts were already scheduled or posted, so nothing was changed for them. Open Scheduled to see them.');
    expect(postsMade([done, already('scheduled')])).toEqual([{ id: 'p1', draftId: 'a', keepsOthers: false }]);
    expect(postsMade([already('scheduled')])).toEqual([]);
  });

  it('counts the Undo as a person counts posts: one draft on two accounts is one post', () => {
    const made = [
      { id: 'p1', draftId: 'a', keepsOthers: false },
      { id: 'p2', draftId: 'a', keepsOthers: false },
      { id: 'p3', draftId: 'b', keepsOthers: false },
    ];
    expect(postsBack(made, { canceled: ['p1', 'p2', 'p3'], kept: [] })).toEqual({ canceled: 2, kept: 0, stillScheduled: 0, unconfirmed: 0 });
    expect(postsBack(made, { canceled: ['p1', 'p3'], kept: [{ id: 'p2', reason: 'x' }] })).toEqual({ canceled: 1, kept: 1, stillScheduled: 0, unconfirmed: 0 });
  });

  it('keeps a lost Undo reply uncertain and preserves a confirmed refusal', () => {
    expect(approvalUndoNotice([], { kind: 'unreachable' })).toEqual({
      message: "Builtiz couldn't confirm the undo. Check Scheduled before trying again.", tone: 'failed',
    });
    expect(approvalUndoNotice([], { kind: 'refused', status: 409, message: 'This post was posted.' })).toEqual({
      message: 'This post was posted.', tone: 'failed',
    });
    expect(approvalUndoNotice([], { kind: 'signed_out' })).toBeNull();
  });

  it.each([
    'Builtiz is still making sure this post was not posted.',
    'Builtiz has to check LinkedIn for this post first.',
  ])('does not call a kept copy already posting when the API says %s', (reason) => {
    const made = [
      { id: 'p1', draftId: 'a', keepsOthers: false },
      { id: 'p2', draftId: 'a', keepsOthers: false },
      { id: 'p3', draftId: 'b', keepsOthers: false },
    ];
    expect(approvalUndoNotice(made, { kind: 'ok', value: { canceled: ['p1', 'p3'], kept: [{ id: 'p2', reason }] } })).toEqual({
      message: 'Moved 1 post back. 1 post was not fully moved back. Check its status before trying again.', tone: 'failed',
    });
  });

  it('does not treat a missing or contradictory result as a confirmed move', () => {
    const made = [
      { id: 'missing', draftId: 'a', keepsOthers: false },
      { id: 'both', draftId: 'b', keepsOthers: false },
      { id: 'done', draftId: 'c', keepsOthers: false },
    ];
    const value = { canceled: ['both', 'done'], kept: [{ id: 'both', reason: 'Cannot move' }] };
    expect(postsBack(made, value)).toEqual({ canceled: 1, kept: 0, stillScheduled: 0, unconfirmed: 2 });
    expect(approvalUndoNotice(made, { kind: 'ok', value })).toEqual({
      message: "Moved 1 post back. Builtiz couldn't confirm the undo for 2 posts. Check Scheduled before trying again.", tone: 'failed',
    });
  });

  it('names only the copies moved by this Undo when a draft has other accounts', () => {
    const made = [
      { id: 'p1', draftId: 'a', keepsOthers: true },
      { id: 'p2', draftId: 'b', keepsOthers: false },
    ];
    const back = postsBack(made, { canceled: ['p1', 'p2'], kept: [] });
    expect(back).toEqual({ canceled: 1, kept: 0, stillScheduled: 1, unconfirmed: 0 });
    expect(undoneWords(back.canceled, back.kept, back.stillScheduled)).toBe('Moved 1 post back. It waits here again. Moved 1 post back from the social accounts you approved. Check its other accounts separately.');
    expect(undoneWords(0, 1, 2)).toBe('Moved 2 posts back from the social accounts you approved. Check their other accounts separately. 1 post was not fully moved back. Check its status before trying again.');
    const { keepsOthers } = postsMade([{ id: 'a', outcome: 'scheduled', posts: [{ id: 'p1', state: 'scheduled' } as Post], leftOut: [], keepsOthers: true }])[0]!;
    expect(keepsOthers).toBe(true);
  });
});

const account = (id: string, network: SocialAccount['network'], more: Partial<SocialAccount> = {}) => ({ id, network, handle: `${network}.test`, name: '', state: 'connected', textMax: null, ...more }) as SocialAccount;
const file = (id: string, kind: AttachedMedia['kind'] = 'image', more: Partial<AttachedMedia> = {}): AttachedMedia => ({
  id,
  kind,
  url: `/api/media/${id}/file`,
  description: '',
  contentType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
  width: 1080,
  height: kind === 'video' ? 1920 : 1080,
  bytes: 1000,
  ...(kind === 'video' ? { durationMs: 30_000 } : {}),
  ...more,
});
/** A row as the API answers it since the row check: with its files, choices and details, empty when it has none. */
const full = (id: string, more: Partial<ApprovalDraft> = {}) => draft(id, { media: [], mediaChoices: {}, networkDetails: {}, formatted: false, formattedVersions: [], ...more });
const ACCOUNTS = [account('b1', 'bluesky'), account('i1', 'instagram'), account('t1', 'tiktok'), account('y1', 'youtube'), account('x1', 'x')];

describe('what a row still needs before it can post', () => {
  it('needs nothing when every chosen network can take it', () => {
    expect(rowNeeds(full('a', { socialAccountIds: ['b1'] }), ACCOUNTS)).toEqual([]);
    expect(rowNeeds(full('a', { socialAccountIds: ['b1', 'i1'], media: [file('m1')] }), ACCOUNTS)).toEqual([]);
  });

  it('says what Instagram, YouTube and a network over its length need, in the words the composer uses', () => {
    expect(rowNeeds(full('a', { socialAccountIds: ['b1', 'i1'] }), ACCOUNTS)).toEqual(['Instagram needs a video or images.']);
    // YouTube: a video first, then its title, who can see it and the made-for-kids answer, one at a time.
    expect(rowNeeds(full('a', { socialAccountIds: ['y1'] }), ACCOUNTS)).toEqual(['YouTube needs a video.']);
    const video = { media: [file('v1', 'video')] };
    expect(rowNeeds(full('a', { socialAccountIds: ['y1'], ...video }), ACCOUNTS)).toEqual(['YouTube needs a title for the video.']);
    expect(rowNeeds(full('a', { socialAccountIds: ['y1'], ...video, networkDetails: { youtube: { videoTitle: 'One minute', visibility: 'unlisted' } } }), ACCOUNTS)).toEqual(['YouTube asks whether the video is made for kids.']);
    expect(rowNeeds(full('a', { socialAccountIds: ['y1'], ...video, networkDetails: { youtube: { videoTitle: 'One minute', visibility: 'unlisted', madeForKids: false } } }), ACCOUNTS)).toEqual([]);
    const long = 'a'.repeat(300);
    expect(rowNeeds(full('a', { socialAccountIds: ['b1', 'x1'], text: long }), ACCOUNTS)).toEqual(['X is 20 characters over, so this will not post there.']);
    // X's own words fit: the shared words' length is then not X's.
    expect(rowNeeds(full('a', { socialAccountIds: ['b1', 'x1'], text: long, versions: { x: 'Short.' } }), ACCOUNTS)).toEqual([]);
    // Two accounts on one network say its sentence once.
    expect(rowNeeds(full('a', { socialAccountIds: ['i1', 'i2'] }), [...ACCOUNTS, account('i2', 'instagram')])).toEqual(['Instagram needs a video or images.']);
  });

  it('always sends a TikTok post to the post itself, also when its files and choices are complete', () => {
    expect(rowNeeds(full('a', { socialAccountIds: ['b1', 't1'] }), ACCOUNTS)).toEqual(['TikTok needs a video or images.', TIKTOK_FROM_THE_POST]);
    const choices = { visibility: 'SELF_ONLY', allowComments: false, allowDuet: false, allowStitch: false, discloseYourBrand: false, discloseBranded: false, madeWithAi: false, seenFor: ['t1'] } as NonNullable<ApprovalDraft['networkDetails']>['tiktok'];
    expect(rowNeeds(full('a', { socialAccountIds: ['t1'], media: [file('p1')], networkDetails: { tiktok: choices } }), ACCOUNTS)).toEqual([TIKTOK_FROM_THE_POST]);
    expect(needsNext([TIKTOK_FROM_THE_POST])).toBe('Press Edit, then schedule it from there.');
    expect(needsNext(['Instagram needs a video or images.'])).toBe('Press Edit to change it.');
  });

  it('still checks destinations on an older draft without media details', () => {
    const older = draft('a', { socialAccountIds: ['i1'] });
    expect(rowNeeds(older, ACCOUNTS)).toEqual([]);
    expect(rowNeeds(older, null)).toEqual(["Builtiz couldn't load every social account for this draft."]);
  });

  it.each([
    ['failed lookup', null],
    ['empty lookup', []],
    ['only the first account', [account('b1', 'bluesky')]],
    ['second account disconnected', [...ACCOUNTS, account('b2', 'bluesky', { state: 'disconnected' })]],
    ['duplicate first account instead of the second', [...ACCOUNTS, account('b1', 'bluesky')]],
  ] as const)('keeps a row out of both Approve and Approve all after a %s', (_, accounts) => {
    const one = full('a', { socialAccountIds: ['b1', 'b2'] });
    const at = NOW + 3_600_000;
    const times = new Map([[one.id, at]]);
    const problems = new Map<string, string>();
    const needs = new Map([[one.id, rowNeeds(one, accounts)]]);
    const out = rowsOut(problems, needs);
    const problem = "Builtiz couldn't load every social account for this draft.";
    expect(needs.get(one.id)).toEqual([problem]);
    expect(approvalAccounts(one, accounts)).toBeNull();
    expect(rowState(one, { at, now: NOW, problems, out, accounts })).toMatchObject({ ready: false, fix: 'retry', problem });
    expect(pressPlan([one], times, new Set(), NOW, problems, needs, one).ready).toEqual([]);
    expect(pressPlan([one], times, new Set(), NOW, problems, needs)).toEqual({ ready: [], left: [one] });
  });

  it('keeps complete rows usable, then restores the full audience only when it can be shown', () => {
    const one = full('a', { socialAccountIds: ['b1'] });
    const two = full('b', { socialAccountIds: ['b2', 'b1'] });
    const rows = [one, two];
    const times = new Map(rows.map((row) => [row.id, NOW + 3_600_000]));
    const ready = (accounts: SocialAccount[]) => {
      const needs = new Map(rows.map((row) => [row.id, rowNeeds(row, accounts)]));
      return pressPlan(rows, times, new Set(), NOW, new Map(), needs).ready.map((item) => item.socialAccountIds);
    };
    expect(ready(ACCOUNTS)).toEqual([['b1']]);
    const loaded = [...ACCOUNTS, account('b2', 'bluesky')];
    expect(approvalAccounts(two, loaded)?.map((one) => one.id)).toEqual(['b2', 'b1']);
    expect(ready(loaded)).toEqual([['b1'], ['b2', 'b1']]);
    expect(rowNeeds(full('c', { socialAccountIds: [] }), null)).toEqual([]);
  });

  it('Approve all leaves such a row out, and names it', () => {
    const rows = [full('a', { socialAccountIds: ['b1'] }), full('b', { title: 'Launch day', socialAccountIds: ['i1'] })];
    const at = NOW + 3_600_000;
    const needing = new Set(rows.filter((row) => rowNeeds(row, ACCOUNTS).length > 0).map((row) => row.id));
    expect(approveItems(rows, new Map([['a', at], ['b', at]]), new Set(), NOW, needing).map((item) => item.id)).toEqual(['a']);
    expect(leftOutWords([rows[1]!])).toBe('Left out: "Launch day". What it needs is under it.');
    expect(leftOutWords([rows[1]!, full('c')])).toBe('Left out: "Launch day" and "Shipped it". What each needs is under it.');
    expect(leftOutWords([rows[1]!, full('c'), full('d', { title: 'Third' })])).toBe('Left out: "Launch day", "Shipped it" and "Third". What each needs is under it.');
    expect(leftOutWords([full('c'), full('d'), full('e'), full('f')])).toBe('4 drafts were left out. What each needs is under it.');
    expect(leftOutWords([])).toBe('');
    // A long start of the words is cut; a draft with no words has a name too.
    expect(draftName(full('g', { excerpt: 'Shipped dark mode for every screen of the app today, at last' }))).toBe('Shipped dark mode for every screen of th…');
    expect(draftName(full('g', { excerpt: '' }))).toBe('Untitled draft');
  });
});

describe("a network's own choices on a row", () => {
  it("shows YouTube's only when a YouTube account is chosen on the draft", () => {
    const youtube = { videoTitle: 'One minute', visibility: 'unlisted' } as const;
    expect(shownChoices(full('a', { socialAccountIds: ['b1'], networkDetails: { youtube } }), ACCOUNTS)).toEqual({ youtube: null });
    expect(shownChoices(full('a', { socialAccountIds: ['b1', 'y1'], networkDetails: { youtube } }), ACCOUNTS)).toEqual({ youtube });
    // A chosen YouTube account with nothing chosen yet still shows the box: its lines say what is missing.
    expect(shownChoices(full('a', { socialAccountIds: ['y1'] }), ACCOUNTS)).toEqual({ youtube: {} });
    // An older API answers only `youtube`; with the accounts not loaded nothing can be told, so it is shown as before.
    expect(shownChoices(draft('a', { socialAccountIds: ['y1'], youtube }), ACCOUNTS)).toEqual({ youtube });
    expect(shownChoices(draft('a', { socialAccountIds: ['b1'], youtube }), null)).toEqual({ youtube });
  });
});

describe('the words of one row', () => {
  it('names its files, and says why Approve on it did nothing', () => {
    expect(filesLabel([file('a'), file('b')])).toBe('2 images');
    expect(filesLabel([file('v', 'video')])).toBe('1 video');
    expect(filesLabel([file('v', 'video'), file('a'), file('b')])).toBe('1 video and 2 images');
    // An older API says no kind: read as images, as before.
    expect(filesLabel([{}])).toBe('1 image');
    expect(fileName(file('v', 'video'), 1)).toBe('Video 1, no description');
    expect(fileName(file('a', 'image', { description: ' The settings screen ' }), 2)).toBe('The settings screen');
    expect(fileName({ description: '' }, 2)).toBe('Image 2, no description');
    expect(oneNotReady(NO_TIME)).toBe('Choose a time for this post. Nothing was scheduled.');
    expect(oneNotReady(null)).toBe('This draft needs a change first. Its reason is under it. Nothing was scheduled.');
  });
});

describe('what one press sends', () => {
  const row = (id: string): ApprovalDraft => ({ id, title: id, excerpt: '', text: id, versions: {}, revision: 1, proposedAt: null, socialAccountIds: ['s1'], writtenBy: 'Claude', images: [] }) as unknown as ApprovalDraft;
  const now = Date.UTC(2026, 11, 15, 12);
  const later = now + 3_600_000;
  const drafts = [row('ready'), row('skipped'), row('needs'), row('needs-skipped'), row('refused')];
  const times = new Map(drafts.map((draft) => [draft.id, later] as const));
  const skipped = new Set(['skipped', 'needs-skipped']);
  const problems = new Map([['refused', 'Builtiz refused it.']]);
  const needs = new Map<string, string[]>([['ready', []], ['needs', ['Instagram needs a video or images.']], ['needs-skipped', ['YouTube needs a video.']]]);

  it('counts as out every row refused at the last press or that a network still needs something for', () => {
    expect([...rowsOut(problems, needs)].sort()).toEqual(['needs', 'needs-skipped', 'refused']);
  });

  it('Approve all sends the rows that can go, and names the rows a network still needs something for, never a skipped one', () => {
    const plan = pressPlan(drafts, times, skipped, now, problems, needs);
    expect(plan.ready.map((item) => item.id)).toEqual(['ready']);
    expect(plan.left.map((draft) => draft.id)).toEqual(['needs']);
  });

  it("a row's own Approve sends a skipped row, and never one that is refused or still needs something", () => {
    expect(pressPlan(drafts, times, skipped, now, problems, needs, drafts[1]).ready.map((item) => item.id)).toEqual(['skipped']);
    expect(pressPlan(drafts, times, skipped, now, problems, needs, drafts[2]).ready).toEqual([]);
    expect(pressPlan(drafts, times, skipped, now, problems, needs, drafts[3]).ready).toEqual([]);
    expect(pressPlan(drafts, times, skipped, now, problems, needs, drafts[4]).ready).toEqual([]);
    expect(pressPlan(drafts, times, skipped, now, problems, needs, drafts[1]).left).toEqual([]);
  });

  it('says the list is behind only when both counts are known and differ', () => {
    expect(listBehind(4, 3)).toBe(true);
    expect(listBehind(2, 3)).toBe(true);
    expect(listBehind(3, 3)).toBe(false);
    expect(listBehind(null, 3)).toBe(false);
    expect(listBehind(4, null)).toBe(false);
  });
});

describe('a video tile', () => {
  it('says its length as a phone shows it', () => {
    expect(videoLength(30_000)).toBe('0:30');
    expect(videoLength(7_400)).toBe('0:07');
    expect(videoLength(600_000)).toBe('10:00');
  });
});

describe('the short marks of a row (the redesign: one chip per network, the fix as its button)', () => {
  const at = NOW + 3_600_000;

  it('says nothing for a row that can go', () => {
    const row = full('a', { socialAccountIds: ['b1'] });
    expect(rowChips(row, ACCOUNTS, rowProblem(row, at, NOW))).toEqual([]);
    expect(rowFix(rowChips(row, ACCOUNTS, null), null)).toBeNull();
  });

  it("gives each network that needs something one chip, in the rail's own words, with the whole sentence beside it", () => {
    expect(rowChips(full('a', { socialAccountIds: ['b1', 'i1'] }), ACCOUNTS, null)).toEqual([{ network: 'instagram', tag: 'No video or images', sentence: 'Instagram needs a video or images.' }]);
    expect(rowChips(full('a', { socialAccountIds: ['b1', 'x1'], text: 'a'.repeat(300) }), ACCOUNTS, null)).toEqual([{ network: 'x', tag: '20 over', sentence: 'X is 20 characters over, so this will not post there.' }]);
    expect(rowChips(full('a', { socialAccountIds: ['y1'] }), ACCOUNTS, null)).toEqual([{ network: 'youtube', tag: 'No video', sentence: 'YouTube needs a video.' }]);
    // A network's own choices still to make: said as such, not the rail's one word under its mark.
    expect(rowChips(full('a', { socialAccountIds: ['y1'], media: [file('v1', 'video')] }), ACCOUNTS, null)).toEqual([{ network: 'youtube', tag: 'Choices to make', sentence: 'YouTube needs a title for the video.' }]);
    // Two accounts on one network: one chip.
    expect(rowChips(full('a', { socialAccountIds: ['i1', 'i2'] }), [...ACCOUNTS, account('i2', 'instagram')], null)).toHaveLength(1);
  });

  it('gives a TikTok row one TikTok chip that sends it to the post, whatever else TikTok needs', () => {
    const chips = rowChips(full('a', { socialAccountIds: ['t1', 'i1'] }), ACCOUNTS, null);
    expect(chips).toEqual([
      { network: 'tiktok', tag: 'Schedule in the post', sentence: TIKTOK_FROM_THE_POST },
      { network: 'instagram', tag: 'No video or images', sentence: 'Instagram needs a video or images.' },
    ]);
    expect(rowFix(chips, null)).toBe('edit');
  });

  it("marks a row with no time, a time that cannot be used or no social account, and its button is that row's fix", () => {
    const row = full('a', { socialAccountIds: ['b1'] });
    expect(rowChips(row, ACCOUNTS, NO_TIME)).toEqual([{ network: null, tag: 'No posting time', sentence: NO_TIME }]);
    expect(rowFix(rowChips(row, ACCOUNTS, NO_TIME), NO_TIME)).toBe('choose_time');
    const passed = rowProblem(row, NOW - 1, NOW)!;
    expect(rowChips(row, ACCOUNTS, passed)).toEqual([{ network: null, tag: 'Time has passed', sentence: passed }]);
    expect(rowFix(rowChips(row, ACCOUNTS, passed), passed)).toBe('change_time');
    const none = full('b', { socialAccountIds: [] });
    expect(rowChips(none, ACCOUNTS, NO_ACCOUNT)).toEqual([{ network: null, tag: 'No social account', sentence: NO_ACCOUNT }]);
    expect(rowFix(rowChips(none, ACCOUNTS, NO_ACCOUNT), NO_ACCOUNT)).toBe('edit');
    // A network's need comes first: Edit fixes it, and a time is chosen there too.
    const both = full('c', { socialAccountIds: ['i1'] });
    expect(rowFix(rowChips(both, ACCOUNTS, NO_TIME), NO_TIME)).toBe('edit');
  });

  it("keeps Builtiz's own refusal at the last press as its sentence, with Edit, and no chip", () => {
    const refusal = 'This draft changed after this page loaded. Nothing was scheduled. Press Edit to check it, then approve it again.';
    expect(rowChips(full('a', { socialAccountIds: ['b1'] }), ACCOUNTS, refusal)).toEqual([]);
    expect(rowFix([], refusal)).toBe('edit');
  });

  it('does not judge a row it cannot read', () => {
    expect(rowChips(full('a', { socialAccountIds: ['i1'] }), null, null)).toEqual([]);
    expect(rowChips(draft('a', { socialAccountIds: ['i1'] }), ACCOUNTS, null)).toEqual([]);
  });
});

describe('what "Show all" holds that two lines do not', () => {
  it("names the networks with their own words, only those the draft posts to", () => {
    expect(ownWordsHint(full('a', { socialAccountIds: ['b1'] }), ACCOUNTS)).toBeNull();
    expect(ownWordsHint(full('a', { socialAccountIds: ['b1', 'x1'], versions: { x: 'Short.' } }), ACCOUNTS)).toBe('X has its own words');
    expect(ownWordsHint(full('a', { socialAccountIds: ['b1', 'x1', 'i1'], versions: { x: 'Short.', instagram: 'Long.' } }), ACCOUNTS)).toBe('Own words for 2 networks');
    // Words for a network the draft no longer posts to are not posted, so not named.
    expect(ownWordsHint(full('a', { socialAccountIds: ['b1'], versions: { x: 'Short.' } }), ACCOUNTS)).toBeNull();
    // Social accounts not loaded: every version is named, since any may post.
    expect(ownWordsHint(full('a', { socialAccountIds: ['b1'], versions: { x: 'Short.' } }), null)).toBe('X has its own words');
  });
});

describe('the empty screen', () => {
  it('offers to connect an AI assistant only when none is connected', () => {
    expect(emptyWords([])).toEqual({ title: 'No drafts to review', line: 'Drafts from your assistant appear here for review. You can write your own posts in Write.', action: { label: 'Connect an AI assistant', href: '/settings#ai-assistants' } });
    expect(emptyWords(null).action).toEqual({ label: 'Check connections', href: '/settings#ai-assistants' });
    expect(emptyWords(['Claude Code'])).toEqual({ title: 'No drafts to review', line: 'Ask Claude Code to draft a post, then review it here.', action: { label: 'New post', href: '/drafts/new' } });
    expect(emptyWords(['Claude Code', 'ChatGPT']).line).toBe('Ask one of your AI assistants to draft a post, then review it here.');
  });

  it('says only its title until the assistants are read, so a connected one is never told to connect', () => {
    expect(emptyWords(undefined)).toEqual({ title: 'No drafts to review', line: null, action: null });
  });

});

describe('what Approve all sends is the Ready card, less the rows skipped', () => {
  it('says the person skipped every draft when every Ready row is skipped, whatever waits under Needs a change', () => {
    // Counted over the Ready card: 2 ready, both skipped, while 3 more wait with a change to make.
    expect(nothingReady({ ready: 2, skipped: 2, needing: 3, out: 1 })).toBe('You skipped every draft. Nothing was scheduled.');
  });

  it('puts a row in Ready exactly when a press would send it (every shape of a row)', () => {
    const at = { none: null, passed: NOW - 60_000, soon: NOW + 60_000, later: NOW + 3_600_000 };
    let shapes = 0;
    for (const accounts of [[], ['s1']] as string[][])
      for (const [timeName, time] of Object.entries(at))
        for (const refused of [false, true])
          for (const needy of [false, true])
            for (const skip of [false, true]) {
              const one = draft(`${accounts.length}-${timeName}-${refused}-${needy}-${skip}`, { socialAccountIds: accounts });
              const times = new Map([[one.id, time]]);
              const problems = new Map(refused ? [[one.id, 'This draft changed after this page loaded.']] : []);
              const needs = new Map([[one.id, needy ? ['Instagram needs a video or images.'] : []]]);
              const skipped = new Set(skip ? [one.id] : []);
              const out = rowsOut(problems, needs);
              const state = rowState(one, { at: time, now: NOW, problems, out, accounts: [account('s1', 'bluesky')] });
              const sent = approveItems([one], times, skipped, NOW, out).map((item) => item.id);
              expect(sent, one.id).toEqual(state.ready && !skip ? [one.id] : []);
              // A row that cannot go always has a press that fixes it; one that can, none.
              expect(state.fix === null, one.id).toBe(state.ready);
              shapes += 1;
            }
    expect(shapes).toBe(64);
  });
});
