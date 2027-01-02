import type { AccountRow } from './post-rows';
import { describe, expect, it } from 'vitest';
import type { SocialAccount } from '@builtiz/contracts';
import { railNetworks } from './network-rail';
import { chipStates } from './post-targets';
import {
  buttonWhere,
  checkPlan,
  checkWords,
  choiceOnceSettled,
  dayLine,
  fullMonth,
  fullMonths,
  learnFullMonths,
  openTimeWithRoom,
  roomFromWords,
  goesToWords,
  nextOpenWords,
  sayWhere,
  secondsLeft,
  settledOf,
  settledSaid,
  settledWords,
  typingIn,
  rowsRepeatBar,
  networksOf,
  checkKeys,
  coveredFor,
  undoKey,
  backOfferedAt,
  cancelTakes,
  canceledWords,
  countsDown,
  placeAtPress,
  setAsideBy,
  settledByPress,
  soonCheck,
  soonOf,
} from './schedule-bar';
import { LONGEST_TIMER_MS, SOON_MS } from './schedule-actions';

type Account = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>;
const acc = (id: string, network: Account['network']): Account => ({ id, network, handle: `${id}.bsky.social`, name: id, state: 'connected' });
const SKY = acc('sky', 'bluesky');
const SKY2 = acc('sky2', 'bluesky');
const LI = acc('li', 'linkedin');
const ALL = [LI, SKY, SKY2];
const rail = (chosen: string[], text = 'hello', versions = {}) => railNetworks(chipStates(ALL, chosen, []), { text, versions }, []);

const ZONE = 'America/Los_Angeles';
// Tue, Nov 24 2026, 10:00 AM in Los Angeles.
const NOW = Date.parse('2026-11-24T18:00:00Z');
const WED_905 = Date.parse('2026-11-25T17:05:00Z');

const post = (id: string, network: Account['network'], state: 'scheduled' | 'posting' | 'posted' | 'failed' | 'on_hold' | 'checking', publishAt = WED_905) => ({ id, network, state, publishAt: new Date(publishAt).toISOString() });

describe('where, in a button and in a sentence', () => {
  it('a button names one network, else counts them', () => {
    expect(buttonWhere(['bluesky'])).toBe('Bluesky');
    expect(buttonWhere(['bluesky', 'linkedin'])).toBe('2 networks');
  });
  it('a sentence names up to two networks, else counts them', () => {
    expect(sayWhere(['bluesky', 'linkedin'])).toBe('Bluesky and LinkedIn');
    expect(sayWhere(['bluesky', 'linkedin', 'x' as never])).toBe('3 networks');
  });
});

describe('the two lines beside the date and time', () => {
  it('how far ahead the day is, and the zone by its city', () => {
    expect(dayLine(WED_905, ZONE, NOW)).toBe('Tomorrow · Los Angeles time');
    expect(dayLine(NOW + 3_600_000, ZONE, NOW)).toBe('Today · Los Angeles time');
    expect(dayLine(WED_905 + 2 * 86_400_000, ZONE, NOW)).toBe('In 3 days · Los Angeles time');
    expect(dayLine(null, ZONE, NOW)).toBe('Los Angeles time');
  });
  it('the next open time, with its weekday', () => {
    expect(nextOpenWords(WED_905, ZONE)).toBe('Next open time: Wed, 9:05 AM');
  });
});

describe('the check before Schedule and Post now', () => {
  it('lists the accounts the press sends by network, and the chosen networks left out', () => {
    const plan = checkPlan([SKY, SKY2], rail(['sky', 'sky2', 'li'], 'x'.repeat(310)));
    // 310 characters: over on Bluesky (300), fine on LinkedIn; here only Bluesky is sent, to show the grouping.
    expect(plan.goes.map((one) => [one.network, one.accounts.map((a) => a.id)])).toEqual([['bluesky', ['sky', 'sky2']]]);
    expect(plan.left).toEqual([{ network: 'bluesky', tag: '10 over', who: null, count: 2 }]);
    expect(plan.accounts).toBe(2);
  });

  it('warns only for the exact destinations at risk and makes the shortcut stop for review', () => {
    const previous = { state: 'failed' as const, problem: 'not_on_network' as const, network: SKY.network, socialAccount: SKY };
    const single = checkPlan([SKY, LI], [], [previous, previous]);
    expect(single.repeatWarning).toBe('An earlier post may still appear. Check @sky.bsky.social on Bluesky before sending again.');
    expect(checkKeys(single)).toEqual({ startOn: 'warning', shortcutConfirms: false });
    const multiple = checkPlan([SKY, SKY2], [], [previous, { ...previous, problem: 'not_found_after_check', socialAccount: SKY2 }]);
    expect(multiple.repeatWarning).toContain('2 accounts');
    expect(checkPlan([SKY2], [], [previous]).repeatWarning).toBeUndefined();
    expect(checkPlan([SKY], [], [
      { ...previous, network: LI.network }, { ...previous, socialAccount: null }, { ...previous, problem: 'refused' },
    ]).repeatWarning).toBeUndefined();
  });

  it('says this post will be scheduled on how many accounts, when, and in which zone', () => {
    const plan = checkPlan([SKY, SKY2, LI], rail(['sky', 'sky2', 'li']));
    expect(checkWords(plan, WED_905, ZONE, NOW)).toEqual({ title: 'Schedule on 2 networks?', line: 'Builtiz will schedule this post for Wed, Nov 25 at 9:05 AM (Los Angeles time) on 3 accounts.', button: 'Schedule on 2 networks' });
    expect(checkWords(checkPlan([LI], rail(['li'])), WED_905, ZONE, NOW).line).toBe('Builtiz will schedule this post for Wed, Nov 25 at 9:05 AM (Los Angeles time) on 1 account.');
    expect(checkWords(checkPlan([LI], rail(['li'])), 'now', ZONE, NOW)).toEqual({ title: 'Post now on LinkedIn?', line: '1 account posts in 15 seconds. You can cancel until then.', button: 'Post now on LinkedIn' });
    expect(goesToWords(2)).toBe('Goes to · 2 networks');
  });
});

describe('the settled bar', () => {
  const base = { soon: [], waiting: [], changed: false, retiming: false, posts: [], madeHere: [], now: NOW };

  it('scheduled: while the posts wait for their time and have the newest words', () => {
    const waiting = [post('a', 'bluesky', 'scheduled'), post('b', 'linkedin', 'scheduled')];
    expect(settledOf({ ...base, waiting, posts: waiting })).toEqual({ kind: 'scheduled', at: WED_905, networks: ['bluesky', 'linkedin'] });
    // Edited since, or "Change the time" pressed: the fields come back.
    expect(settledOf({ ...base, waiting, posts: waiting, changed: true })).toBeNull();
    expect(settledOf({ ...base, waiting, posts: waiting, retiming: true })).toBeNull();
  });

  it('posting: counts down to the latest time of the posts about to post', () => {
    const soon = [post('a', 'bluesky', 'scheduled', NOW + 14_000), post('b', 'linkedin', 'scheduled', NOW + 15_000)];
    expect(settledOf({ ...base, soon, waiting: soon, posts: soon })).toEqual({ kind: 'posting', at: NOW + 15_000, networks: ['bluesky', 'linkedin'], pending: { ids: ['a', 'b'], networks: ['bluesky', 'linkedin'] } });
  });

  it('past its time, a post made here is still posting until it is posted; then Posted', () => {
    const going = [post('a', 'bluesky', 'posting', NOW - 1000)];
    expect(settledOf({ ...base, posts: going, madeHere: ['a'] })?.kind).toBe('posting');
    const done = [post('a', 'bluesky', 'posted', NOW - 1000), post('b', 'linkedin', 'on_hold', NOW - 1000)];
    expect(settledOf({ ...base, posts: done, madeHere: ['a', 'b'] })).toEqual({ kind: 'posted', networks: ['bluesky'] });
    // A post that failed is said by its own row, not as Posted.
    expect(settledOf({ ...base, posts: [post('a', 'bluesky', 'failed', NOW - 1000)], madeHere: ['a'] })).toBeNull();
    // A post that went out before this pane opened: no "Just now".
    expect(settledOf({ ...base, posts: [post('a', 'bluesky', 'posted', NOW - 1000)] })).toBeNull();
  });

  it('keeps only the delayed scheduled destinations cancellable when another part of a Post now already started', () => {
    const waiting = { ...post('a', 'bluesky', 'scheduled', NOW - 600_000), waitingForDelivery: true as const };
    const later = { ...post('b', 'mastodon', 'scheduled', NOW - 600_000), rescheduledFor: new Date(NOW + 60_000).toISOString() };
    const started = post('c', 'linkedin', 'posting', NOW - 600_000);
    const posted = post('done', 'discord', 'posted', NOW - 600_000);
    const unrelated = post('other', 'telegram', 'scheduled', NOW + 2_000);
    const posts = [waiting, later, started, posted, unrelated];
    const input = { ...base, posts, waiting: [waiting, later, unrelated], madeHere: ['a', 'b', 'c', 'done'], soon: [unrelated] };
    const settled = settledOf(input)!;
    expect(settled).toEqual({ kind: 'waiting', ids: ['a', 'b'], networks: ['bluesky', 'mastodon'] });
    expect(settledWords(settled, ZONE, NOW)).toMatchObject({ line: 'Still scheduled on Bluesky and Mastodon', sub: 'Delivery time is uncertain.', back: 'Cancel post' });
    expect(backOfferedAt(settled, ZONE, NOW)).toBe(true);
    expect(cancelTakes([unrelated], posts, input.madeHere, settled).map((one) => one.id)).toEqual(['a', 'b']);
    expect(canceledWords([waiting, later], posts)).toBe('Canceled the scheduled posts.');
    expect(settledOf({ ...input, changed: true })).toBeNull();
    const expired = { ...later, rescheduledFor: undefined };
    expect(settledOf({ ...base, posts: [expired], waiting: [expired], madeHere: ['b'] })).toMatchObject({ kind: 'waiting', ids: ['b'] });
  });

  it('does not announce Posting now at zero seconds while the last observation still says scheduled', () => {
    const item = post('a', 'bluesky', 'scheduled', NOW + 5_000);
    const settled = settledOf({ ...base, soon: [item], waiting: [item], posts: [item], madeHere: ['a'] })!;
    expect(settledWords(settled, ZONE, NOW)).toMatchObject({ line: 'Posting on Bluesky in 5 seconds', back: 'Cancel post' });
    expect(settledWords(settled, ZONE, NOW + 5_000)).toMatchObject({ line: 'Still scheduled on Bluesky', back: 'Cancel post' });
    expect(cancelTakes([item], [{ ...item, state: 'posting' }], ['a'], settled)).toEqual([]);
  });

  it('says what happened, the way back, and the header pill', () => {
    expect(settledWords({ kind: 'scheduled', at: WED_905, networks: ['bluesky', 'linkedin'] }, ZONE, NOW)).toEqual({
      line: 'Scheduled for Wed, Nov 25, 9:05 AM on Bluesky and LinkedIn',
      sub: 'Los Angeles time',
      back: 'Unschedule',
      pill: 'Scheduled · Wed, Nov 25, 9:05 AM',
    });
    expect(settledWords({ kind: 'posting', at: NOW + 12_000, networks: ['bluesky'] }, ZONE, NOW)).toMatchObject({ line: 'Posting on Bluesky in 12 seconds', sub: 'Nothing is posted yet.', back: 'Cancel post' });
    expect(settledWords({ kind: 'posting', at: NOW + 1_000, networks: ['bluesky'] }, ZONE, NOW).line).toBe('Posting on Bluesky in 1 second');
    // Its time has come: nothing to cancel any more.
    expect(settledWords({ kind: 'posting', at: NOW, networks: ['bluesky'] }, ZONE, NOW)).toMatchObject({ line: 'Posting on Bluesky now', back: null });
    expect(settledWords({ kind: 'posted', networks: ['bluesky', 'linkedin'] }, ZONE, NOW)).toEqual({ line: 'Posted on Bluesky and LinkedIn', sub: 'Just now', back: null, pill: 'Posted' });
  });

  it('the test network of a local build is named nowhere', () => {
    expect(settledWords({ kind: 'scheduled', at: WED_905, networks: [] }, ZONE, NOW).line).toBe('Scheduled for Wed, Nov 25, 9:05 AM');
    expect(settledWords({ kind: 'posting', at: NOW + 3_000, networks: [] }, ZONE, NOW).line).toBe('Posting in 3 seconds');
  });

  it('reads aloud once where the way back is', () => {
    expect(settledSaid({ kind: 'scheduled', at: WED_905, networks: ['bluesky'] }, ZONE, NOW)).toBe('Scheduled for Wed, Nov 25, 9:05 AM (Los Angeles time) on Bluesky. Unschedule is in the bar.');
    expect(settledSaid({ kind: 'posting', at: NOW + 15_000, networks: ['bluesky'] }, ZONE, NOW)).toBe('Posting on Bluesky in 15 seconds. Cancel post is in the bar.');
    expect(settledSaid({ kind: 'posting', at: NOW + 1_000, networks: ['bluesky'] }, ZONE, NOW)).toBe('Posting on Bluesky in 1 second. Cancel post is in the bar.');
  });

  it('counts whole seconds, never below 0', () => {
    expect(secondsLeft(NOW + 14_100, NOW)).toBe(15);
    expect(secondsLeft(NOW - 5_000, NOW)).toBe(0);
  });
});

describe('once settled', () => {
  it('the networks left out are no longer chosen, and the choice before is kept for Unschedule', () => {
    const marks = rail(['sky', 'li'], 'x'.repeat(310));
    const next = choiceOnceSettled(['sky', 'li'], marks, {});
    expect(next.chosen).toEqual(['li']);
    expect(next.before).toEqual(['sky', 'li']);
    expect(next.last).toEqual({ bluesky: ['sky'] });
  });

  it('nothing left out: the choice stays', () => {
    expect(choiceOnceSettled(['sky', 'li'], rail(['sky', 'li']), {}).chosen).toEqual(['sky', 'li']);
  });
});

describe('Command or Control with Z', () => {
  const key = (more: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: 'z', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
  it('alone, with either key', () => {
    expect(undoKey(key({ metaKey: true }))).toBe(true);
    expect(undoKey(key({ ctrlKey: true }))).toBe(true);
    expect(undoKey(key({ metaKey: true, shiftKey: true }))).toBe(false);
    expect(undoKey(key({}))).toBe(false);
  });
  it('never while typing in a field or the words', () => {
    expect(typingIn({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(typingIn({ tagName: 'INPUT', type: 'time' })).toBe(true);
    expect(typingIn({ tagName: 'TEXTAREA' })).toBe(true);
    expect(typingIn({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(typingIn({ tagName: 'BUTTON' })).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});

describe('when Command or Control with Z waits for a layer over the page', () => {
  const inside = {} as Element;
  const holds = (role: string, place = true) => ({ role, place, contains: (node: Element | null) => node === inside });
  const lacks = (role: string) => ({ role, place: true, contains: () => false });
  it('works in the dialog that holds the focus (the post over the Calendar, the phone sheet)', () => {
    expect(coveredFor(inside, [holds('dialog')])).toBe(false);
    expect(coveredFor(inside, [])).toBe(false);
  });
  it('waits under a dialog that does not hold the focus, a menu or a question', () => {
    // A place under the place that holds the focus (the Calendar's panel under its rail sheet) is not over it.
    expect(coveredFor(inside, [lacks('dialog'), holds('dialog')])).toBe(false);
    // A place that does not hold the focus, with the focus elsewhere: waits.
    expect(coveredFor(inside, [lacks('dialog')])).toBe(true);
    expect(coveredFor(inside, [holds('menu')])).toBe(true);
    expect(coveredFor(inside, [holds('alertdialog')])).toBe(true);
    // The check, the date's popover or a sign-in dialog holding the focus is a question, not a place.
    expect(coveredFor(inside, [holds('dialog', false)])).toBe(true);
  });
});

describe("the accounts' rows while the bar is settled", () => {
  const row = (state: string, more: object = {}) => ({ state, next: null, line: {}, ...more }) as unknown as AccountRow;
  const waiting = [row('scheduled'), row('scheduled')];
  it('hide while they would only repeat Scheduled or Posting', () => {
    expect(rowsRepeatBar('scheduled', waiting, 0)).toBe(true);
    expect(rowsRepeatBar('posting', [row('scheduled'), row('posting')], 0)).toBe(true);
  });
  it('show when a row needs the person or says more, when something can be added, once posted, and when not settled', () => {
    expect(rowsRepeatBar('scheduled', [row('scheduled'), row('on_hold')], 0)).toBe(false);
    expect(rowsRepeatBar('posting', [row('failed')], 0)).toBe(false);
    expect(rowsRepeatBar('scheduled', [row('scheduled'), row('scheduled', { ownTime: 'Thu 9:00 AM' })], 0)).toBe(false);
    expect(rowsRepeatBar('scheduled', [row('scheduled', { line: { words: 'Own words' } })], 0)).toBe(false);
    expect(rowsRepeatBar('scheduled', waiting, 1)).toBe(false);
    expect(rowsRepeatBar('posted', [row('posted')], 0)).toBe(false);
    expect(rowsRepeatBar(null, waiting, 0)).toBe(false);
  });
});

describe('the networks a post goes to, in words', () => {
  it('keep the one order networks have everywhere, whatever order the posts came in', () => {
    expect(networksOf([{ network: 'linkedin' }, { network: 'bluesky' }, { network: 'test' }])).toEqual(['bluesky', 'linkedin']);
  });
});

describe('where the check puts the keyboard', () => {
  it('on the blue button, and the shortcut confirms, when nothing is left out', () => {
    expect(checkKeys({ left: [] })).toEqual({ startOn: 'go', shortcutConfirms: true });
  });
  it('on "See the fixes", and the shortcut never confirms, when a network is left out', () => {
    expect(checkKeys({ left: [{ network: 'linkedin', tag: '12 over', who: null, count: 1 }] })).toEqual({ startOn: 'fixes', shortcutConfirms: false });
  });
});

describe('the press', () => {
  it('sends only to the accounts the chips showed that are still connected', () => {
    const read = [LI, { ...SKY, state: 'disconnected' as const }, SKY2];
    expect(placeAtPress([LI, SKY2], read, { shown: 3, now: 3 }, false)).toEqual({ current: [LI, SKY2], changed: false });
  });

  it('sends nothing when an account the chips showed went or changed in another tab', () => {
    // Disconnected since: it is not sent, and the press says the place changed.
    expect(placeAtPress([LI, SKY], [LI, { ...SKY, state: 'disconnected' as const }], { shown: 2, now: 1 }, false)).toEqual({ current: [LI], changed: true });
    // Needs reconnecting since: its post would go on hold, which the chips did not say.
    expect(placeAtPress([SKY], [{ ...SKY, state: 'needs_reconnecting' as const }], { shown: 1, now: 1 }, false).changed).toBe(true);
  });

  it("the pane's own press sends nothing when the first account was connected or the last went since; one account alone is not asked", () => {
    // No account chosen and none connected (the test network): an account connected in another tab changes where it goes.
    expect(placeAtPress([], [LI], { shown: 0, now: 1 }, false).changed).toBe(true);
    expect(placeAtPress([LI], [LI], { shown: 1, now: 2 }, false).changed).toBe(false);
    expect(placeAtPress([LI], [LI], { shown: 0, now: 1 }, true).changed).toBe(false);
  });

  it('a failed post or one on hold that the API replaced is set aside; live posts and those still answered stay', () => {
    const before = [post('f', 'bluesky', 'failed'), post('h', 'linkedin', 'on_hold'), post('s', 'bluesky', 'scheduled'), post('kept', 'linkedin', 'failed')];
    expect(setAsideBy(before, [{ id: 's' }, { id: 'kept' }, { id: 'new' }])).toEqual(['f', 'h']);
  });

  it('Schedule settles the bar on its time and networks; Post now counts down to its latest post and keeps the posts it made', () => {
    const made = [post('a', 'linkedin', 'scheduled', NOW + 15_000), post('b', 'bluesky', 'scheduled', NOW + 16_000), post('c', 'linkedin', 'on_hold', NOW + 15_000)];
    expect(settledByPress(made, WED_905)).toEqual({ settled: { kind: 'scheduled', at: WED_905, networks: ['bluesky', 'linkedin'] }, madeHere: [] });
    expect(settledByPress(made, 'now')).toEqual({ settled: { kind: 'posting', at: NOW + 16_000, networks: ['bluesky', 'linkedin'], pending: { ids: ['a', 'b'], networks: ['bluesky', 'linkedin'] } }, madeHere: ['a', 'b'] });
  });

  it('every post went straight on hold: nothing is settled, their rows say so', () => {
    expect(settledByPress([post('a', 'linkedin', 'on_hold')], 'now')).toBeNull();
  });
});

describe('the way back', () => {
  it('"Cancel post" takes back the posts about to be posted, else those this pane posted now that still wait', () => {
    const soon = [post('a', 'bluesky', 'scheduled', NOW + 10_000)];
    const posts = [post('a', 'bluesky', 'scheduled', NOW + 10_000), post('b', 'linkedin', 'scheduled', NOW + 11_000), post('c', 'linkedin', 'posting', NOW - 1_000), post('d', 'bluesky', 'scheduled')];
    expect(cancelTakes(soon, posts, ['b', 'c']).map((one) => one.id)).toEqual(['a']);
    // Nothing counted down (the pane was drawn before the timer): the posts made here that still wait, never one posting.
    expect(cancelTakes([], posts, ['b', 'c']).map((one) => one.id)).toEqual(['b']);
    // A post this pane did not make is never canceled by it.
    expect(cancelTakes([], posts, [])).toEqual([]);
  });

  it('is offered while the bar says Scheduled or counts down, and not once the post is posting or posted', () => {
    expect(backOfferedAt({ kind: 'scheduled', at: WED_905, networks: ['bluesky'] }, ZONE, NOW)).toBe(true);
    expect(backOfferedAt({ kind: 'posting', at: NOW + 5_000, networks: ['bluesky'] }, ZONE, NOW)).toBe(true);
    expect(backOfferedAt({ kind: 'posting', at: NOW, networks: ['bluesky'] }, ZONE, NOW)).toBe(false);
    expect(backOfferedAt({ kind: 'posted', networks: ['bluesky'] }, ZONE, NOW)).toBe(false);
    expect(backOfferedAt(null, ZONE, NOW)).toBe(false);
  });
});

describe('posts about to be posted', () => {
  it('the timer: soon from 20 seconds before the time, never longer than a timer keeps, none when nothing waits', () => {
    const at = NOW + 60 * 60_000;
    expect(soonCheck(new Date(at).toISOString(), at - SOON_MS)).toEqual({ soon: true, wait: null });
    expect(soonCheck(new Date(at).toISOString(), NOW)).toEqual({ soon: false, wait: at - SOON_MS - NOW });
    expect(soonCheck(new Date(NOW + 40 * 24 * 3_600_000).toISOString(), NOW)).toEqual({ soon: false, wait: LONGEST_TIMER_MS });
    expect(soonCheck(null, NOW)).toEqual({ soon: false, wait: null });
    // Well past its time and still waiting: not "in a few seconds", and no timer.
    expect(soonCheck(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toEqual({ soon: false, wait: null });
  });

  it('are the waiting posts whose time is here', () => {
    const waiting = [post('a', 'bluesky', 'scheduled', NOW + 10_000), post('b', 'linkedin', 'scheduled', NOW + 60 * 60_000)];
    expect(soonOf(waiting, NOW).map((one) => one.id)).toEqual(['a']);
  });

  it('are counted down, except while they lack the newest words or a network asked Builtiz to wait', () => {
    const soon = [{ ...post('a', 'bluesky', 'scheduled', NOW + 10_000), problem: null }];
    expect(countsDown(soon, false)).toBe(true);
    expect(countsDown(soon, true)).toBe(false);
    expect(countsDown([...soon, { ...post('b', 'linkedin', 'scheduled', NOW + 10_000), problem: 'limited' as const }], false)).toBe(false);
    expect(countsDown([...soon, { ...soon[0]!, waitingForDelivery: true }], false)).toBe(false);
    expect(countsDown([...soon, { ...soon[0]!, rescheduledFor: new Date(NOW + 60_000).toISOString() }], false)).toBe(false);
    expect(countsDown([], false)).toBe(false);
  });
});

describe('the open time and a full plan month', () => {
  const LA = 'America/Los_Angeles';
  const at = (iso: string) => Date.parse(iso);
  const dec = { from: at('2026-11-14T17:30:00Z'), until: at('2026-12-14T17:30:00Z') };
  const jan = { from: dec.until, until: at('2027-01-14T17:30:00Z') };
  const full = (month: { from: number; until: number }, problem = 'plan_used') => ({ leftOut: { problem, from: new Date(month.from).toISOString(), until: new Date(month.until).toISOString() } });

  it('a month is full only when the plan leaves every chosen account out of it', () => {
    expect(fullMonth(['a', 'b'], new Map([['a', full(dec)], ['b', full(dec)]]))).toEqual(dec);
    // One account still has room, or is left out for another reason, or has no answer yet: a time there posts something.
    expect(fullMonth(['a', 'b'], new Map<string, { leftOut: ReturnType<typeof full>['leftOut'] | null }>([['a', full(dec)], ['b', { leftOut: null }]]))).toBeNull();
    expect(fullMonth(['a'], new Map([['a', full(dec, 'daily_used')]]))).toBeNull();
    expect(fullMonth(['a', 'b'], new Map([['a', full(dec)]]))).toBeNull();
    expect(fullMonth([], new Map())).toBeNull();
    // Months that differ (X by its own count): the one that ends last.
    expect(fullMonth(['a', 'b'], new Map([['a', full(dec)], ['b', full({ from: dec.from, until: jan.until })]]))).toEqual({ from: dec.from, until: jan.until });
  });

  it('remembers the months the check said are full, and forgets one when the check finds room in it', () => {
    const one = fullMonths([], at('2026-12-01T17:00:00Z'), dec);
    expect(one).toEqual([dec]);
    // An answer about another month says nothing about this one.
    expect(fullMonths(one, at('2026-12-20T17:00:00Z'), null)).toEqual([dec]);
    expect(fullMonths(one, at('2026-12-20T17:00:00Z'), jan)).toEqual([dec, jan]);
    expect(fullMonths(one, at('2026-12-01T17:00:00Z'), dec)).toBe(one);
    // Room again (a post was moved to drafts): the month is offered again.
    expect(fullMonths(one, at('2026-12-02T17:00:00Z'), null)).toEqual([]);
  });

  it('forgets every full month when the chosen accounts change: what was full for X says nothing about LinkedIn', () => {
    const start = { accounts: '', months: [] };
    const learned = learnFullMonths(start, ['x'], at('2026-12-01T17:00:00Z'), dec);
    expect(learned).toEqual({ accounts: 'x', months: [dec] });
    // The same accounts, in any order, keep what is known; an answer about another time (null: not about this screen) changes nothing.
    expect(learnFullMonths(learned, ['x'], null, null)).toBe(learned);
    expect(learnFullMonths({ accounts: 'a b', months: [dec] }, ['b', 'a'], null, null).months).toEqual([dec]);
    // Other accounts: nothing is known until their own check answers.
    expect(learnFullMonths(learned, ['linkedin'], null, null)).toEqual({ accounts: 'linkedin', months: [] });
    expect(learnFullMonths(learned, ['x', 'linkedin'], at('2026-12-20T17:00:00Z'), jan)).toEqual({ accounts: 'linkedin x', months: [jan] });
  });

  it('never offers a time inside a full month: the first open time from the day the month starts again', () => {
    const offered = at('2026-12-01T17:00:00Z');
    expect(openTimeWithRoom(offered, [], LA, [])).toBe(offered);
    // 14 Dec 9:30 AM in Los Angeles is when the count starts again: the first default time 10 minutes on is 12:30 PM.
    expect(openTimeWithRoom(offered, [dec], LA, [])).toBe(at('2026-12-14T20:30:00Z'));
    // That time is taken: the next one.
    expect(openTimeWithRoom(offered, [dec], LA, [at('2026-12-14T20:30:00Z')])).toBe(at('2026-12-15T01:00:00Z'));
    // The next month is full too: on to the one after.
    expect(openTimeWithRoom(offered, [jan, dec], LA, [])).toBe(at('2027-01-14T20:30:00Z'));
    // A full month the offered time is not in (the person looked at a later month) moves nothing.
    expect(openTimeWithRoom(offered, [jan], LA, [])).toBe(offered);
    // The month's last moment is the next month's first.
    expect(openTimeWithRoom(dec.until, [dec], LA, [])).toBe(dec.until);
  });

  it('names the date of an open time a week or more away, since a weekday alone would be read as this week', () => {
    const now = at('2026-12-13T20:00:00Z');
    expect(nextOpenWords(at('2026-12-17T01:00:00Z'), LA, now)).toBe('Next open time: Wed, 5:00 PM');
    expect(nextOpenWords(at('2027-01-14T01:00:00Z'), LA, now)).toBe('Next open time: Wed, Jan 13, 2027, 5:00 PM');
  });

  it('says why the open time is a month away', () => {
    expect(roomFromWords(dec.until, LA, at('2026-12-01T17:00:00Z'))).toBe('Your plan does not cover more posts until Mon, Dec 14, 9:30 AM. This is the first open time after that.');
    // Every chosen account on X: a paid plan counts X posts only, so "more posts" would be untrue.
    expect(roomFromWords(dec.until, LA, at('2026-12-01T17:00:00Z'), true)).toBe('Your plan does not cover more X posts until Mon, Dec 14, 9:30 AM. This is the first open time after that.');
  });
});
