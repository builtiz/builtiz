import { describe, expect, it } from 'vitest';
import type { SocialAccount } from '@builtiz/contracts';
import { checkPlan } from './schedule-bar';
import { leftOutSentence } from './schedule-checks';
import {
  allWords,
  addedWords,
  marksBetween,
  paintNetworks,
  allNone,
  chooseAll,
  chooseNone,
  chooseOnly,
  countLine,
  dividerWords,
  fixesFor,
  fixWords,
  hintWords,
  keptRailWidth,
  leftOutHeading,
  leftOutOf,
  leftOutWords,
  notGoingWords,
  pressNetwork,
  pressRange,
  railNetworks,
  railTileTag,
  railWidth,
  RAIL_DEFAULT,
  withoutLeftOut,
  withoutWords,
  foldsRail,
  lineMarks,
  postingLine,
  SPLIT_FROM,
} from './network-rail';
import { chipStates } from './post-targets';

type Account = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>;
const acc = (id: string, network: Account['network'], more: Partial<Account> = {}): Account => ({ id, network, handle: id, name: id, state: 'connected', ...more });
const SKY = acc('sky', 'bluesky');
const SKY2 = acc('sky2', 'bluesky');
const LI = acc('li', 'linkedin');
const ALL = [LI, SKY, SKY2];
const words = (text: string, versions = {}) => ({ text, versions });
const rail = (chosen: string[], text = 'hello', versions = {}, posts: { state: 'scheduled' | 'posted' | 'failed'; socialAccount: { id: string } }[] = [], accounts = ALL) =>
  railNetworks(chipStates(accounts, chosen, posts), words(text, versions), posts as never);

describe('the marks: one per connected network', () => {
  it('in one fixed order, whatever the order of the accounts, with its accounts and how many are on', () => {
    const marks = rail(['sky']);
    expect(marks.map((one) => one.network)).toEqual(['bluesky', 'linkedin']);
    expect(marks.map((one) => [one.on, one.total, one.checked])).toEqual([
      [1, 2, 'mixed'],
      [0, 1, 'false'],
    ]);
    expect(rail(['sky', 'sky2'])[0]!.checked).toBe('true');
  });

  it('a network whose words are too long is left out, in red words under its mark, with the sentence the main button reads', () => {
    const [sky] = rail(['sky', 'li'], 'x'.repeat(312));
    expect(sky!.problem).toEqual({ kind: 'over', by: 12, leftOut: true, sentence: 'Bluesky is 12 characters over, so this will not post there.', accounts: ['sky'] });
    expect(sky!.tag).toBe('12 over');
    expect(sky!.state).toBe('12 over · 1 of 2 accounts');
  });

  it('an empty version is left out; empty shared words are not (the post just has no words yet)', () => {
    expect(rail(['sky'], 'hello', { bluesky: '' })[0]!.problem).toMatchObject({ kind: 'empty', leftOut: true, sentence: 'The Bluesky version is empty, so this will not post there.' });
    expect(rail(['sky'], 'hello', { bluesky: '' })[0]!.tag).toBe('No words');
    expect(rail(['sky'], '')[0]!.problem).toBeNull();
  });

  it('an account that needs reconnecting is red but not left out: its post waits on hold', () => {
    const marks = rail(['sky'], 'hello', {}, [], [acc('sky', 'bluesky', { state: 'needs_reconnecting' })]);
    expect(marks[0]!.problem).toMatchObject({ kind: 'reconnect', leftOut: false });
    expect(marks[0]!.tag).toBe('Reconnect');
    expect(countLine(marks)).toEqual({ line: '@sky on Bluesky', leftOut: 0 });
  });

  it('a network that is off has no problem, and says how many accounts it has', () => {
    const li = rail(['sky'], 'x'.repeat(4000))[1]!;
    expect(li.problem).toBeNull();
    expect(li.state).toBe('Off · 1 account');
  });

  it('an account already holding this post is not judged by the words again', () => {
    const marks = rail([], 'x'.repeat(400), {}, [{ state: 'scheduled', socialAccount: { id: 'sky' } }]);
    expect(marks[0]!.on).toBe(1);
    expect(marks[0]!.problem).toBeNull();
  });

  it('says the room left, and own words', () => {
    expect(rail(['li'], 'hello', { linkedin: 'hi' })[1]!.state).toBe('2,998 left · own words');
  });
});

describe('the count: what will post', () => {
  it('names one account, counts several, and says nowhere when nothing is chosen', () => {
    expect(countLine(rail(['sky']))).toEqual({ line: '@sky on Bluesky', leftOut: 0 });
    expect(countLine(rail(['sky', 'sky2']))).toEqual({ line: '2 accounts on Bluesky', leftOut: 0 });
    expect(countLine(rail(['sky', 'li']))).toEqual({ line: '2 accounts on 2 networks', leftOut: 0 });
    expect(countLine(rail([]))).toEqual({ line: 'Nowhere yet', leftOut: 0 });
    expect(countLine([])).toEqual({ line: 'No social account yet', leftOut: 0 });
  });

  it('leaves out the networks that will not get it, and counts them on the second line', () => {
    const marks = rail(['sky', 'sky2', 'li'], 'x'.repeat(400));
    // Counted in accounts: both Bluesky accounts are left out.
    expect(countLine(marks)).toEqual({ line: '@li on LinkedIn', leftOut: 2 });
    expect(leftOutOf(marks).map((one) => one.network)).toEqual(['bluesky']);
    expect(leftOutWords(1, false)).toEqual({ words: '1 left out', label: '1 left out. Show why' });
    expect(leftOutWords(2, true).label).toBe('2 left out. Hide why');
  });
});

describe('the left-out list', () => {
  it('names its fixes: a version when another network shares the words, the own words, or the shared words again', () => {
    const over = rail(['sky', 'li'], 'x'.repeat(400));
    expect(fixesFor(over[0]!, 2)).toEqual(['write']);
    expect(fixesFor(over[0]!, 1)).toEqual([]);
    expect(fixesFor(rail(['sky'], 'hi', { bluesky: 'x'.repeat(400) })[0]!, 2)).toEqual(['edit']);
    expect(fixesFor(rail(['sky'], 'hi', { bluesky: '' })[0]!, 2)).toEqual(['shared']);
    expect(fixWords('write', 'bluesky')).toBe('Write a Bluesky version');
    expect(fixWords('edit', 'linkedin')).toBe('Edit the LinkedIn version');
    expect(fixWords('shared', 'linkedin')).toBe('Use the shared words again');
  });

  it('its heading and its one button speak of one account or several', () => {
    expect(leftOutHeading(1)).toEqual({ title: 'Left out · 1 account', line: 'This account is chosen, but this post will not go to it.', button: 'Post without it' });
    expect(leftOutHeading(2).button).toBe('Post without them');
  });

  it('"Post without them" un-chooses the left-out networks only', () => {
    const marks = rail(['sky', 'li'], 'x'.repeat(400));
    expect(withoutLeftOut(['sky', 'li'], marks, {}).chosen).toEqual(['li']);
    expect(notGoingWords(['bluesky'])).toBe('This post will not go to Bluesky.');
    expect(notGoingWords(['bluesky', 'linkedin'])).toBe('This post will not go to 2 networks.');
  });
});

describe('choosing by network', () => {
  it('a press turns a network off, and on again with the accounts it had last', () => {
    const off = pressNetwork(['sky', 'li'], rail(['sky', 'li']), 'bluesky', {});
    expect(off).toEqual({ chosen: ['li'], last: { bluesky: ['sky'] }, on: false, held: false });
    const on = pressNetwork(off.chosen, rail(off.chosen), 'bluesky', off.last);
    expect(on.chosen).toEqual(['li', 'sky']);
    expect(on.on).toBe(true);
  });

  it('a network never chosen comes on with all its accounts', () => {
    expect(pressNetwork([], rail([]), 'bluesky', {}).chosen).toEqual(['sky', 'sky2']);
  });

  it('a network with a post on one of its accounts changes nothing on a press: its accounts open instead', () => {
    const posts = [{ state: 'scheduled' as const, socialAccount: { id: 'sky' } }];
    const marks = rail(['sky', 'sky2'], 'hello', {}, posts);
    expect(pressNetwork(['sky', 'sky2'], marks, 'bluesky', {})).toEqual({ chosen: ['sky', 'sky2'], last: {}, on: true, held: true });
    // A drag, a range or None never takes a post off either: only what is free leaves, the held account stays chosen.
    expect(paintNetworks(['sky', 'sky2'], marks, ['bluesky'], false, {}).changed).toEqual([]);
    expect(chooseNone(['sky', 'sky2'], marks, {}).chosen).toEqual(['sky']);
    // On again: only what can be chosen is added.
    expect(pressNetwork([], rail([], 'hello', {}, []), 'bluesky', {}).chosen).toEqual(['sky', 'sky2']);
  });

  it('Shift and a press give every network between the state of the one pressed before', () => {
    expect(pressRange(['sky'], rail(['sky']), 'bluesky', 'linkedin', {}).chosen).toEqual(['sky', 'li']);
    expect(pressRange(['li'], rail(['li']), 'bluesky', 'linkedin', {}).chosen).toEqual([]);
  });

  it('All, None and Only', () => {
    expect(chooseAll(['li'], rail(['li']))).toEqual(['li', 'sky', 'sky2']);
    expect(chooseNone(['sky', 'li'], rail(['sky', 'li']), {})).toEqual({ chosen: [], last: { bluesky: ['sky'], linkedin: ['li'] } });
    expect(chooseOnly(['sky', 'li'], rail(['sky', 'li']), 'linkedin', {}).chosen).toEqual(['li']);
    expect(chooseOnly(['sky'], rail(['sky']), 'linkedin', {}).chosen).toEqual(['li']);
  });

  it('offers All while some account is not chosen, and None while something is', () => {
    expect(allNone(['sky'], rail(['sky']))).toEqual({ all: true, none: true });
    expect(allNone(['sky', 'sky2', 'li'], rail(['sky', 'sky2', 'li']))).toEqual({ all: false, none: true });
    expect(allNone([], rail([]))).toEqual({ all: true, none: false });
    // One account in all: None is the same press as its mark.
    expect(allNone(['sky'], rail(['sky'], 'hi', {}, [], [SKY])).none).toBe(false);
  });

  it('the hint under the marks', () => {
    expect(hintWords(2)).toBe('');
    expect(hintWords(5)).toBe('Shift-click for several.');
    expect(hintWords(5, true)).toBe('Drag or Shift-click for several.');
  });
});

describe("the rail's width", () => {
  it('is 360 at first, from 320 to 560, and leaves the words at least 480', () => {
    expect(railWidth(360, 1200)).toBe(360);
    expect(railWidth(900, 1200)).toBe(560);
    expect(railWidth(100, 1200)).toBe(320);
    expect(railWidth(560, 900)).toBe(420);
    // Too little room for both: the rail keeps its least.
    expect(railWidth(560, 700)).toBe(320);
    expect(railWidth(Number.NaN, 1200)).toBe(RAIL_DEFAULT);
  });

  it('a kept width is used only when it is one the rail can take', () => {
    expect(keptRailWidth('400')).toBe(400);
    expect(keptRailWidth(null)).toBe(RAIL_DEFAULT);
    expect(keptRailWidth('9000')).toBe(RAIL_DEFAULT);
    expect(keptRailWidth('wide')).toBe(RAIL_DEFAULT);
  });

  it('the line says both widths', () => {
    expect(dividerWords(1040, 360)).toBe('Words 1,040 pixels wide, Posting to 360');
  });
});

describe('a drag across the marks', () => {
  it('the first mark decides: every network crossed turns on (its usual accounts), or off', () => {
    const on = paintNetworks([], rail([]), ['bluesky', 'linkedin'], true, {});
    expect(on.chosen.sort()).toEqual(['li', 'sky', 'sky2']);
    expect(on.changed).toEqual(['bluesky', 'linkedin']);
    const off = paintNetworks(['sky', 'li'], rail(['sky', 'li']), ['bluesky', 'linkedin'], false, {});
    expect(off.chosen).toEqual([]);
    expect(off.last).toEqual({ bluesky: ['sky'], linkedin: ['li'] });
    expect(paintNetworks(['sky'], rail(['sky']), ['bluesky'], true, {}).changed).toEqual([]);
    expect(addedWords(2, '3 accounts on 2 networks')).toBe('2 networks added. This post now goes to 3 accounts on 2 networks.');
  });

  it('a fast pointer that skips marks in one row or one column fills those between', () => {
    expect(marksBetween(12, 0, 3, 5)).toEqual([0, 1, 2, 3]);
    expect(marksBetween(12, 1, 11, 5)).toEqual([1, 6, 11]);
    expect(marksBetween(12, 0, 7, 5)).toEqual([7]);
    expect(marksBetween(12, 0, -1, 5)).toEqual([]);
  });
});

describe('the phone layout: the rail folds to one line over the words', () => {
  it('folds under 832 px of pane: words 480, rail 320 and the line between need that much side by side', () => {
    expect(SPLIT_FROM).toBe(832);
    expect(foldsRail(375)).toBe(true);
    expect(foldsRail(736)).toBe(true);
    expect(foldsRail(831)).toBe(true);
    expect(foldsRail(832)).toBe(false);
  });

  it('says where the post goes in one line, with up to 3 marks of the chosen networks and how many more', () => {
    expect(postingLine(rail(['sky', 'li']))).toEqual({ top: 'Posting to', leftOut: 0, line: '2 accounts on 2 networks', marks: ['bluesky', 'linkedin'], more: 0 });
    expect(postingLine(rail([]))).toEqual({ top: 'Posting to', leftOut: 0, line: 'Nowhere yet', marks: [], more: 0 });
  });

  it('counts what is left out on the first line', () => {
    const line = postingLine(rail(['sky', 'li'], 'x'.repeat(400)));
    expect(line.top).toBe('Posting to · 1 left out');
    expect(line.leftOut).toBe(1);
    expect(line.line).toBe('@li on LinkedIn');
    // A left-out network is still chosen: its mark stays in the line.
    expect(line.marks).toEqual(['bluesky', 'linkedin']);
  });

  it('with nothing connected, asks to connect one', () => {
    expect(postingLine([])).toEqual({ top: 'No social account yet', leftOut: 0, line: 'Connect one to post', marks: [], more: 0 });
  });

  it('shows 3 marks at most, then +N', () => {
    const many = ['bluesky', 'linkedin', 'test', 'bluesky'].map((network, index) => ({ network, on: index === 3 ? 0 : 1 }));
    expect(lineMarks(many as never)).toEqual({ marks: ['bluesky', 'linkedin', 'test'], more: 0 });
    const five = Array.from({ length: 5 }, (_, index) => ({ network: `n${index}`, on: 1 }));
    expect(lineMarks(five as never)).toEqual({ marks: ['n0', 'n1', 'n2'], more: 2 });
  });
});

describe('the folded line of a post that went out', () => {
  it('says Posted to, without a left-out count', () => {
    const marks = rail(['sky']);
    expect(postingLine(marks, true).top).toBe('Posted to');
    expect(postingLine(marks).top).toBe('Posting to');
  });
});

describe('the All button says what it turns on', () => {
  it('names the networks it can turn on, or the accounts when there is one', () => {
    expect(allWords(rail([]))).toBe('All 2 networks');
    expect(allWords(rail([], 'hello', {}, [], [SKY, SKY2]))).toBe('All accounts');
    // A network whose only account is disconnected is not one All turns on.
    expect(allWords(rail([], 'hello', {}, [], [SKY, acc('li', 'linkedin', { state: 'disconnected' })]))).toBe('All accounts');
  });

  it('counts a network whose account holds this post: All leaves it on, so the count does not drop once a post goes out', () => {
    // Seen on the first live TikTok post (15 Dec): "All 8 networks" before posting, "All 7 networks" after.
    const posted = [{ state: 'posted' as const, socialAccount: { id: 'li' } }];
    expect(allWords(rail(['li'], 'hello', {}, posted, [SKY, LI]))).toBe('All 2 networks');
    expect(allWords(rail(['li'], 'hello', {}, [{ state: 'scheduled', socialAccount: { id: 'li' } }], [SKY, LI]))).toBe('All 2 networks');
  });
});

describe('a limit or a count of its own: one account left out, the network still posts', () => {
  const BIG = { ...acc('big', 'mastodon', { handle: 'maya@big.example' }), textMax: 1000 };
  const SMALL = { ...acc('small', 'mastodon', { handle: 'sam@small.example' }), textMax: 500 };
  const X1 = acc('x1', 'x', { handle: 'maya_builds' });
  const X2 = acc('x2', 'x', { handle: 'maya_two' });
  const MANY = [BIG, SMALL, LI, X1, X2];

  it('names the short account, keeps the other, and counts accounts that go', () => {
    const marks = rail(['big', 'small', 'li'], 'x'.repeat(629), {}, [], MANY);
    const mastodon = marks.find((one) => one.network === 'mastodon')!;
    expect(mastodon.problem).toMatchObject({ kind: 'over', by: 129, leftOut: true, accounts: ['small'] });
    expect(mastodon.problem!.sentence).toBe('@sam@small.example on Mastodon is 129 characters over, so this will not post there.');
    expect(mastodon.tag).toBe('1 left out');
    // Counted to the account that gets the post, not the shorter one left out.
    expect(mastodon.left).toBe(371);
    expect(countLine(marks)).toEqual({ line: '2 accounts on 2 networks', leftOut: 1 });
    expect(leftOutHeading(1).title).toBe('Left out · 1 account');
    // "Post without it" takes off the short account only.
    expect(withoutLeftOut(['big', 'small', 'li'], marks, {}).chosen).toEqual(['big', 'li']);
    expect(withoutWords(marks)).toBe('This post will not go to @sam@small.example.');
  });

  it('a fix for one displayed network leaves the blocked destinations of other networks selected', () => {
    const marks = rail(['big', 'small', 'li'], 'x'.repeat(629), { linkedin: 'x'.repeat(4000) }, [], MANY);
    const mastodon = marks.find(one => one.network === 'mastodon')!;
    expect(marks.find(one => one.network === 'linkedin')?.problem?.leftOut).toBe(true);
    expect(withoutLeftOut(['big', 'small', 'li'], [mastodon], {}).chosen).toEqual(['big', 'li']);
  });

  it('two accounts left out for reasons of their own: each says its own, and the tag is of the first', () => {
    const LATE = { ...acc('late', 'mastodon', { handle: 'lee@big.example' }), textMax: 1000, leftOut: '@lee@big.example has no Mastodon posts left for that day, so this will not post there. Choose another day.' };
    const marks = rail(['small', 'late', 'big'], 'x'.repeat(629), {}, [], [BIG, SMALL, LATE, LI]);
    const mastodon = marks.find((one) => one.network === 'mastodon')!;
    expect(mastodon.problem!.accounts).toEqual(['small', 'late']);
    expect(mastodon.problem!.sentence).toBe('@sam@small.example on Mastodon is 129 characters over, so this will not post there. @lee@big.example has no Mastodon posts left for that day, so this will not post there. Choose another day.');
    expect(mastodon.problem!.by).toBe(129);
    expect(countLine(marks)).toEqual({ line: '@maya@big.example on Mastodon', leftOut: 2 });
  });

  it('a Mastodon link allowance describes links alone in the rail and confirmation', () => {
    const account = {
      ...BIG,
      leftOut: '@maya@big.example has no Mastodon posts with links left.',
      leftOutLinks: true,
    };
    const marks = rail(['big'], 'see https://builtiz.com', {}, [], [account]);
    const mastodon = marks.find((one) => one.network === 'mastodon')!;
    expect(mastodon).toMatchObject({
      problem: { kind: 'counted', links: true },
      tag: 'Link limit',
      state: 'monthly limit reached for posts with links',
    });
    expect(railTileTag(mastodon)).toBe('Limit');
    expect(checkPlan([], marks).left[0]?.tag).toBe('Link limit');
  });

  it('an X post with images alone uses the shared limit and can drop its images', () => {
    const X = { ...acc('x1', 'x', { handle: 'maya' }), leftOut: "@maya used all its X posts with links or images for this post's month, so this will not post there. Post it on X without images, or choose a later time.", leftOutImages: true };
    const x = rail(['x1'], 'a photo', {}, [], [X]).find((one) => one.network === 'x')!;
    expect(x.problem).toMatchObject({ kind: 'counted', withImages: true });
    expect(x.tag).toBe('Link or image limit');
    expect(railTileTag(x)).toBe('Limit');
    expect(x.state).toBe('monthly limit reached for posts with links or images');
    expect(checkPlan([], [x]).left[0]?.tag).toBe('Link or image limit');
    expect(railTileTag({ ...x, on: 2, tag: '1 left out' })).toBe('1 left out');
    // With one network or more, the fix is the same: no other words would help.
    expect(fixesFor(x, 1)).toEqual(['no_images']);
    expect(fixWords('no_images', 'x')).toBe('Post on X without images');
    // A link too: going without the images, and an X version without the link when another network shares the words.
    const BOTH = { ...X, leftOutLinks: true, leftOut: leftOutSentence('x', { problem: 'allowance_used', until: null, images: 'and_link' }, '@maya') };
    const both = rail(['x1', 'li'], 'see https://builtiz.com', {}, [], [LI, BOTH]).find((one) => one.network === 'x')!;
    expect(both.problem).toMatchObject({ kind: 'counted', links: true, withImages: true });
    expect(fixesFor(both, 2)).toEqual(['no_images', 'write']);
    expect(fixesFor(both, 1)).toEqual(['no_images']);
    const LINKS = { ...BOTH, leftOutImages: false, leftOut: leftOutSentence('x', { problem: 'allowance_used', until: null }, '@maya', false, undefined, true) };
    const withoutImages = rail(['x1', 'li'], 'see https://builtiz.com', {}, [], [LI, LINKS]);
    const stillBlocked = withoutImages.find((one) => one.network === 'x')!;
    expect(stillBlocked.state).toBe('monthly limit reached for posts with links or images');
    expect(stillBlocked.problem?.sentence).toContain('Write an X version without the link');
    expect(fixesFor(stillBlocked, 2)).toEqual(['write']);
    expect(countLine(withoutImages)).toMatchObject({ line: expect.stringContaining('LinkedIn'), leftOut: 1 });
  });

  it("an X account whose link posts are used up: its own tag, and with another network chosen, an X version to drop the link", () => {
    const X = { ...acc('x1', 'x', { handle: 'maya' }), leftOut: '@maya has no X posts with links or images left until Mon, Nov 30, 4:00 PM, so this will not post there. Remove the link, or choose a later time.', leftOutLinks: true };
    const marks = rail(['x1', 'li'], 'see https://builtiz.com', {}, [], [LI, X]);
    const x = marks.find((one) => one.network === 'x')!;
    expect(x.problem).toMatchObject({ kind: 'counted', links: true });
    expect(x.tag).toBe('Link or image limit');
    expect(railTileTag(x)).toBe('Limit');
    expect(x.state).toBe('monthly limit reached for posts with links or images');
    expect(fixesFor(x, 2)).toEqual(['write']);
    expect(fixesFor(x, 1)).toEqual([]);
    // A full day is not fixed by other words: no button.
    const DAY = { ...X, leftOut: '@maya has no X posts left until today, 4:00 PM, so this will not post there. Choose a later time.', leftOutLinks: false };
    const day = rail(['x1', 'li'], 'hi', {}, [], [LI, DAY]).find((one) => one.network === 'x')!;
    expect(day.tag).toBe('No posts left');
    expect(railTileTag(day)).toBe('No posts left');
    expect(fixesFor(day, 2)).toEqual([]);
  });

  it("an account the person's plan leaves out says the plan's words, never a count of posts left; with links, an X version still drops the link", () => {
    const PLAN = { ...acc('x1', 'x', { handle: 'maya' }), leftOut: 'Your plan does not cover more X posts until Mon, Nov 30, 4:00 PM, so this will not post on X. Choose a later time.', leftOutPlan: true };
    const plan = rail(['x1', 'li'], 'hi', {}, [], [LI, PLAN]).find((one) => one.network === 'x')!;
    expect(plan.tag).toBe('Not covered by your plan');
    expect(railTileTag(plan)).toBe('Plan');
    expect(plan.state).toContain('not covered by your plan');
    expect(plan.state).not.toContain('left');
    expect(plan.state).not.toContain('monthly limit');
    expect(fixesFor(plan, 2)).toEqual([]);
    const LINKS = { ...PLAN, leftOut: 'Your plan does not cover more X posts with links or images until Mon, Nov 30, 4:00 PM, so this will not post on X. Write an X version without the link, or choose a later time.', leftOutLinks: true };
    const links = rail(['x1', 'li'], 'see https://builtiz.com', {}, [], [LI, LINKS]).find((one) => one.network === 'x')!;
    expect(links.tag).toBe('Not covered by your plan');
    expect(railTileTag(links)).toBe('Plan');
    expect(links.state).toBe('not covered by your plan · monthly limit reached for posts with links or images');
    expect(fixesFor(links, 2)).toEqual(['write']);
  });

  it('a network that takes one account per post: All and its mark turn on one account, and All is not offered again', () => {
    const marks = rail(['li'], 'hi', {}, [], MANY);
    const all = chooseAll(['li'], marks);
    expect(all.filter((id) => id.startsWith('x'))).toEqual(['x1']);
    expect(allNone(all, rail(all, 'hi', {}, [], MANY)).all).toBe(false);
    expect(pressNetwork(['li'], marks, 'x', {}).chosen).toEqual(['li', 'x1']);
    expect(rail(['x1'], 'hi', {}, [], MANY).find((one) => one.network === 'x')!.state).toBe('278 left · as @maya_builds');
  });

  it('an X account holding a post but not in the set still counts as X on: All, the mark and Only add no second one', () => {
    const posts = [{ state: 'scheduled' as const, socialAccount: { id: 'x1' } }];
    const marks = rail(['li'], 'hi', {}, posts, MANY);
    expect(marks.find((one) => one.network === 'x')!.on).toBe(1);
    expect(chooseAll(['li'], marks).filter((id) => id.startsWith('x'))).toEqual([]);
    expect(allNone(['li'], marks).all).toBe(true);
    expect(chooseAll(['li'], marks)).toEqual(['li', 'big', 'small']);
    expect(chooseOnly(['li'], marks, 'x', {}).chosen.filter((id) => id.startsWith('x'))).toEqual([]);
    // On hold (its account to reconnect): still X's one account for this post.
    const held = rail(['li'], 'hi', {}, [{ state: 'on_hold' as never, socialAccount: { id: 'x1' } }], MANY);
    expect(chooseAll(['li'], held).filter((id) => id.startsWith('x'))).toEqual([]);
    expect(pressNetwork(['li'], held, 'x', {}).held).toBe(true);
    // Every other account on: All has nothing left to add.
    const full = rail(['li', 'big', 'small'], 'hi', {}, posts, MANY);
    expect(allNone(['li', 'big', 'small'], full).all).toBe(false);
  });
});
