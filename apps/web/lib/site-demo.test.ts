import assert from 'node:assert/strict';
import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
// The connectors' own source, read in the test only: the page itself never loads them.
import { connectors } from '../../../packages/connectors/src/index.ts';
import { BUILT_NOT_OPEN, DEMO_BOX_START, DEMO_MOMENTS, DEMO_TEXT_MAX, demoBox, demoBoxFromEarly, demoBoxLink, isOwnText, isSampleText, type DemoBox, type DemoBoxAction, type DemoMoment, demoCountLine, demoFoldLine, demoNetworkFromHash, demoNetworks, demoNote, demoOverview, demoStates, demoSummary, findNetworks, demoWords, overAdvice, LIMITS_SAMPLE_POST, SAMPLE_ACCOUNTS, SAMPLE_POST, SHOWN_PAST_LIMIT, typedEarly } from './site-demo';
import { HOSTED_NETWORKS, SITE_NETWORK_ORDER } from './site-claims';

describe('demoNetworks', () => {
  it('shows the networks open on the hosted copy first, then the built ones marked soon, and never one not built', () => {
    const shown = demoNetworks();
    const expected = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network));
    // In the site's order, the open ones first: the same order as the names under the headline.
    expect(shown.map((one) => one.network)).toEqual([...expected.filter((n) => HOSTED_NETWORKS[n] === 'live'), ...expected.filter((n) => HOSTED_NETWORKS[n] !== 'live')]);
    for (const one of shown) expect(one.soon).toBe(HOSTED_NETWORKS[one.network] !== 'live');
    const firstSoon = shown.findIndex((one) => one.soon);
    if (firstSoon >= 0) expect(shown.slice(firstSoon).every((one) => one.soon)).toBe(true);
    expect(shown.map((one) => one.name)).toEqual(shown.map((one) => RULES[one.network].name));
  });

  it('never shows a network whose connector is not built, whether it is claimed live or listed as built', () => {
    // The connectors themselves say which are stubs: the page can never call one built, whatever the claims say.
    const all = connectors();
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network)) expect(all[network].notBuilt, network).toBeUndefined();
    }
    for (const one of demoNetworks()) expect(all[one.network].notBuilt, one.network).toBeUndefined();
  });

  it('never shows a network that is neither live nor built, so the page never calls a stub built', () => {
    // Named by no network: a network's own pull request only adds itself to BUILT_NOT_OPEN.
    const shown = demoNetworks().map((one) => one.network);
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] !== 'live' && !BUILT_NOT_OPEN.has(network)) expect(shown, network).not.toContain(network);
    }
  });

  it('shows Mastodon, live since 28 Nov 2026, not marked soon', () => {
    expect(demoNetworks().find((one) => one.network === 'mastodon')).toEqual({ network: 'mastodon', name: 'Mastodon', soon: false });
  });

  it('shows X, live since 29 Nov 2026, not marked soon', () => {
    expect(demoNetworks().find((one) => one.network === 'x')).toEqual({ network: 'x', name: 'X', soon: false });
  });

  it('shows Threads as built, not open yet, counting an emoji as its bytes', () => {
    expect(demoNetworks().find((one) => one.network === 'threads')).toEqual({ network: 'threads', name: 'Threads', soon: true });
    expect(demoNote('threads', LIMITS_SAMPLE_POST)).toMatchObject({ words: 'Threads · 197 characters left', tone: 'fits' });
    // An emoji weighs more on Threads: the card says why its count drops faster.
    expect(demoNote('threads', 'नमस्ते').note).toBeUndefined();
    expect(demoNote('threads', '👩‍💻')).toMatchObject({ words: 'Threads · 489 characters left', tone: 'fits', note: 'On Threads, an emoji counts as more than 1 character.' });
  });

  it('has a sample account for every network it shows', () => {
    for (const one of demoNetworks()) expect(SAMPLE_ACCOUNTS[one.network], one.network).toBeTruthy();
  });
});

describe('the sample post', () => {
  it('shows each kind of note: Bluesky cuts it, LinkedIn folds it', () => {
    expect(demoNote('bluesky', LIMITS_SAMPLE_POST)).toMatchObject({ words: 'Bluesky · 3 characters over', tone: 'over' });
    expect(demoNote('linkedin', LIMITS_SAMPLE_POST)).toMatchObject({ words: 'LinkedIn · folds after about 210 characters', tone: 'folds' });
    expect(demoCountLine(LIMITS_SAMPLE_POST)).toBe('303 characters · 1 link');
  });
});

describe('demoNote', () => {
  it('says how much room is left while the words fit and do not fold', () => {
    expect(demoNote('bluesky', '')).toMatchObject({ words: 'Bluesky · 300 characters left', tone: 'fits' });
    expect(demoNote('bluesky', 'Shipped.')).toMatchObject({ words: 'Bluesky · 292 characters left', tone: 'fits' });
    expect(demoNote('linkedin', 'Shipped.')).toMatchObject({ words: 'LinkedIn · 2,992 characters left', tone: 'fits' });
  });

  it('counts each network its own way: an emoji is 1 on Bluesky and 3 on LinkedIn', () => {
    expect(demoNote('bluesky', '👩‍💻')).toMatchObject({ words: 'Bluesky · 299 characters left', tone: 'fits' });
    expect(demoNote('linkedin', '👩‍💻')).toMatchObject({ words: 'LinkedIn · 2,997 characters left', tone: 'fits' });
  });

  it('uses the Threads limit on different links and marks the post as over a limit', () => {
    const links = Array.from({ length: 6 }, (_, n) => `https://example.org/${n}`);
    const five = links.slice(0, 5).join(' ');
    expect(demoNote('threads', `${five} ${links[0]}`).tone).toBe('fits');

    const six = links.join(' ');
    const note = demoNote('threads', six);
    expect(note).toMatchObject({ words: 'Threads · 1 link over', detail: '1 link over', tone: 'over' });
    expect(overAdvice('threads', note)).toBe('Remove 1 link from the Threads version.');
    expect(demoOverview(demoStates(six)).line).toMatch(/^Over a limit on 1 of /);
    expect(demoSummary(six)).toContain('Threads: 1 link over');
    expect(demoNote('threads', `${six} ${'x'.repeat(500)}`).detail).toMatch(/^1 link over, \d+ characters over$/);
  });

  it('says how much is over, before it says anything about a fold', () => {
    expect(demoNote('linkedin', 'a '.repeat(1510))).toMatchObject({ words: 'LinkedIn · 20 characters over', tone: 'over' });
    expect(demoNote('bluesky', 'a'.repeat(1301))).toMatchObject({ words: 'Bluesky · 1,001 characters over', tone: 'over' });
  });
});

describe('words', () => {
  it('counts characters and links in a plural-safe line', () => {
    expect(demoCountLine('')).toBe('0 characters');
    expect(demoCountLine('a')).toBe('1 character');
    expect(demoCountLine('see https://a.example/x and https://b.example/y')).toBe('47 characters · 2 links');
    // A link written without https:// is a link too, as X counts it (23), so the box and X's card agree.
    expect(demoCountLine('notes on paperkite.app today')).toBe('28 characters · 1 link');
  });

  it('offers own words for a network that is over', () => {
    expect(overAdvice('bluesky')).toBe('In Builtiz you can give Bluesky its own, shorter words.');
    // X's count differs from the box's because of its links: its count note says why, on its card.
    expect(demoNote('x', 'see https://paperkite.example/notes/2-4').note).toBe('On X, a link counts as 23 characters.');
    expect(demoNote('x', 'no link').note).toBeUndefined();
  });

  it('reads every note in one sentence for screen readers', () => {
    // Each note, then why a count runs ahead of the typing (the sample has a link, so X's note).
    const overview = demoOverview(demoStates(LIMITS_SAMPLE_POST));
    expect(demoSummary(LIMITS_SAMPLE_POST)).toBe(
      `${overview.line} ${overview.over.map((one) => one.note.words.replace(' · ', ': ')).join('. ')}. On X, a link counts as 23 characters.`,
    );
    expect(demoSummary(LIMITS_SAMPLE_POST)).toContain('Bluesky: 3 characters over');
  });
});

describe('demoWords', () => {
  it('draws every word while near the limit, and stops a little past it with "…"', () => {
    expect(demoWords('bluesky', SAMPLE_POST)).toBe(SAMPLE_POST);
    const long = 'a'.repeat(300 + SHOWN_PAST_LIMIT + 50);
    expect(demoWords('bluesky', long)).toBe(`${'a'.repeat(300 + SHOWN_PAST_LIMIT)}…`);
    expect(demoWords('linkedin', long)).toBe(long);
  });

  it('stops a little past the limit as the network counts: on Threads an emoji weighs 4, so fewer are drawn', () => {
    // 500 + 120 counted the Threads way is 155 emoji, not 620.
    expect(demoWords('threads', '😀'.repeat(400))).toBe(`${'😀'.repeat(155)}…`);
  });

  it('never splits what people see as one character', () => {
    const shown = demoWords('bluesky', '👩‍💻'.repeat(500));
    expect(shown.endsWith('👩‍💻…')).toBe(true);
  });
});

describe('typedEarly', () => {
  it('keeps what the visitor typed before the code loaded, and nothing else', () => {
    expect(typedEarly('Hello', SAMPLE_POST)).toBe('Hello');
    expect(typedEarly('', SAMPLE_POST)).toBe('');
    expect(typedEarly(SAMPLE_POST, SAMPLE_POST)).toBeNull();
    expect(typedEarly(null, SAMPLE_POST)).toBeNull();
    expect(typedEarly(undefined, SAMPLE_POST)).toBeNull();
  });
});

describe('demoCountLine at the limit', () => {
  it('leaves room for a full LinkedIn post and its overflow even when each code point takes two units', () => {
    const post = '😀'.repeat(RULES.linkedin.text.max);
    const overflow = post + '😀';
    expect(overflow.length).toBeLessThan(DEMO_TEXT_MAX);
    expect(demoCountLine(post)).toBe('3,000 characters');
    expect(demoNote('linkedin', post).tone).toBe('folds');
    expect(demoNote('linkedin', overflow).detail).toBe('1 character over');
  });

  it('says why typing stops using the visible count at the browser limit', () => {
    expect(demoCountLine('a' + '😀'.repeat(DEMO_TEXT_MAX / 2 - 1))).toBe('3,500 characters, almost at the demo limit');
    expect(demoCountLine('😀'.repeat(DEMO_TEXT_MAX / 2))).toBe('3,500 characters, the most this demo takes');
  });
});

describe('demoOverview, the line above the cards (A3)', () => {
  const state = (name: string, tone: 'over' | 'folds' | 'fits', soon = false) =>
    ({ network: 'bluesky' as const, name, soon, note: { words: `${name} · note`, detail: 'note', tone } });

  it('says how many networks the sample post is too long for, and shows the first of them', () => {
    const overview = demoOverview(demoStates(LIMITS_SAMPLE_POST));
    const total = demoNetworks().length;
    expect(overview.over.length).toBeGreaterThan(0);
    expect(overview.line).toBe(`Too long for ${overview.over.length} of ${total} networks.`);
    expect(overview.first).toBe(overview.over[0]!.network);
    expect(overview.all).toHaveLength(total);
  });

  it('counts the same notes the cards draw, each network once', () => {
    for (const text of [SAMPLE_POST, 'Short post.', 'x'.repeat(600)]) {
      const states = demoStates(text);
      const overview = demoOverview(states);
      expect(overview.over.length).toBe(states.filter((one) => demoNote(one.network, text).tone === 'over').length);
      expect(overview.fits + overview.over.length).toBe(states.length);
      // A network not open yet that is too long still has its pill and its row among the ones too long.
      expect(overview.all.slice(0, overview.over.length).every((one) => one.note.tone === 'over')).toBe(true);
    }
  });

  it('says it fits everywhere when nothing is too long, and shows the first network', () => {
    const overview = demoOverview(demoStates('Short post.'));
    expect(overview.line).toBe(`Fits all ${demoNetworks().length} previews.`);
    expect(overview.first).toBe(demoNetworks()[0]!.network);
  });

  it('holds 40 networks: too long first, then folds, then fits, the ones not open last', () => {
    const states = Array.from({ length: 40 }, (_, i) => state(`Network ${i + 1}`, i % 7 === 0 ? 'over' : i % 11 === 0 ? 'folds' : 'fits', i >= 37));
    const overview = demoOverview(states);
    expect(overview.line).toBe('Too long for 6 of 40 networks.');
    const tones = overview.all.map((one) => one.note.tone);
    expect(tones).toEqual([...tones].sort((a, b) => ['over', 'folds', 'fits'].indexOf(a) - ['over', 'folds', 'fits'].indexOf(b)));
    expect(overview.all.slice(-3).every((one) => one.soon)).toBe(true);
    expect(demoFoldLine(overview)).toBe('Fits on 34');
    // Read aloud, 40 networks stay short: the sentence, the first 3 too long, how many more, and nothing else.
    const summary = demoSummary('x', states);
    expect(summary).toBe('Too long for 6 of 40 networks. Network 1: note. Network 8: note. Network 15: note, and 3 more.');
    const whys = states.map((one, i) => ({ ...one, note: i % 2 === 0 ? { ...one.note, note: 'An emoji counts as 2.' } : one.note }));
    expect(demoSummary('x', whys)).toBe('Too long for 6 of 40 networks. Network 1: note. Network 8: note. Network 15: note, and 3 more. An emoji counts as 2.');
  });

  it('reads well for one network', () => {
    expect(demoOverview([state('A', 'over'), state('B', 'fits')]).line).toBe('Too long for 1 of 2 networks.');
    expect(demoOverview([state('A', 'over')]).line).toBe('Too long for 1 of 1 network.');
    expect(demoOverview([state('A', 'fits')]).line).toBe('Fits the preview.');
  });

  it('finds a network by the start of a word in its name, any case', () => {
    const states = [state('Bluesky', 'fits'), state('Network 12', 'fits'), state('X', 'over')];
    expect(findNetworks(states, 'blu').map((one) => one.name)).toEqual(['Bluesky']);
    expect(findNetworks(states, '12').map((one) => one.name)).toEqual(['Network 12']);
    expect(findNetworks(states, '  ')).toHaveLength(3);
  });
});

describe('a note in two parts', () => {
  it('keeps the words after the name apart, so a row never cuts a sentence by its length', () => {
    for (const one of demoNetworks()) for (const text of [SAMPLE_POST, '', 'x'.repeat(600)]) {
      const note = demoNote(one.network, text);
      expect(note.words).toBe(`${one.name} · ${note.detail}`);
    }
  });
});

describe('editor links', () => {
  it('opens only previews available in this demo', () => {
    expect(demoNetworkFromHash('#write-threads')).toBe('threads');
    expect(demoNetworkFromHash('#write-mastodon')).toBe('mastodon');
    expect(demoNetworkFromHash('#write-youtube')).toBeNull();
    expect(demoNetworkFromHash('#write')).toBeNull();
  });
});

describe('example picker', () => {
  it('starts with a photo walk that fits on every preview and offers the long example separately', () => {
    expect(DEMO_MOMENTS.map((moment) => moment.id)).toEqual(['event', 'release', 'fix', 'launch', 'milestone', 'workshop', 'newsletter', 'map']);
    expect(DEMO_MOMENTS[0]!.text).toBe(SAMPLE_POST);
    expect(DEMO_MOMENTS[1]).toMatchObject({ label: 'Test limits', text: LIMITS_SAMPLE_POST });
    expect(demoOverview(demoStates(SAMPLE_POST)).line).toBe('Fits all 7 previews.');
    expect(demoStates(SAMPLE_POST).every(({ note }) => note.tone === 'fits')).toBe(true);
  });

  it('gives each sample its own answer on the networks', () => {
    const answer = (id: string) => {
      const text = DEMO_MOMENTS.find((moment) => moment.id === id)!.text;
      return { line: demoOverview(demoStates(text)).line, notes: demoStates(text).map((one) => one.note.tone).join(' ') };
    };
    expect(answer('release').line).toBe('Too long for 2 of 7 networks.');
    expect(answer('fix').line).toBe('Too long for 1 of 7 networks.');
    expect(demoOverview(demoStates(DEMO_MOMENTS.find(({ id }) => id === 'fix')!.text)).over.map((one) => one.network)).toEqual(['x']);
    expect(answer('launch').line).toBe('Fits all 7 previews.');
    expect(answer('launch').notes).toContain('folds');
    expect(answer('milestone').line).toBe('Fits all 7 previews.');
    expect(answer('milestone').notes).not.toContain('folds');
    for (const moment of DEMO_MOMENTS) expect(moment.text.length).toBeLessThan(DEMO_TEXT_MAX);
  });

  it('says only what is true of Builtiz today: the live networks, in the site\'s order, and no network that is not open', () => {
    // The samples are about Builtiz itself (Register 10 Dec, 11). When a network opens, this fails: rewrite them.
    const live = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live').map((network) => RULES[network].name);
    const listed = `${live.slice(0, -1).join(', ')} and ${live.at(-1)}`;
    expect(DEMO_MOMENTS.find((moment) => moment.id === 'milestone')!.text).toContain(`posts to ${live.length} networks: ${listed}.`);
    // No sample promises a network: none names one that is not open (15 Dec: two said Threads was next).
    const notOpen = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] !== 'live').map((network) => RULES[network].name);
    expect(notOpen).toContain('Threads');
    for (const moment of DEMO_MOMENTS) for (const name of notOpen) expect(moment.text, `${moment.id} names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
  });
});

describe('demoBox: the visitor\'s own words are never lost', () => {
  const [event, , fix, launch] = DEMO_MOMENTS as [DemoMoment, DemoMoment, DemoMoment, DemoMoment, DemoMoment];
  const heldWords = (box: DemoBox) => box.kept.map((draft) => draft.text);
  const view = (box: DemoBox) => ({ ...box, kept: heldWords(box) });
  const run = (...actions: DemoBoxAction[]) => actions.reduce(demoBox, DEMO_BOX_START);

  it('keeps typed words across example changes', () => {
    const box = run({ type: 'typed', text: 'My post' }, { type: 'moment', moment: fix }, { type: 'moment', moment: launch });
    expect(view(box)).toMatchObject({ text: launch.text, kept: ['My post'] });
    expect(demoBoxLink(box)).toBe('putWordsBack');
    expect(view(demoBox(box, { type: 'putWordsBack' }))).toMatchObject({ text: 'My post', kept: [] });
  });

  it('keeps an edited sample when another example is selected, beside the words held before', () => {
    const edited = run({ type: 'typed', text: 'My post' }, { type: 'moment', moment: fix }, { type: 'typed', text: `${fix.text}!` });
    expect(heldWords(edited)).toEqual(['My post']);
    expect(demoBoxLink(edited)).toBe('putOtherWordsBack');
    const selected = demoBox(edited, { type: 'moment', moment: launch });
    expect(view(selected)).toMatchObject({ text: launch.text, kept: ['My post', `${fix.text}!`] });
    // The newest first, then the one before: both come back.
    const back = demoBox(selected, { type: 'putWordsBack' });
    expect(view(back)).toMatchObject({ text: `${fix.text}!`, kept: ['My post'] });
    expect(demoBoxLink(back)).toBe('putOtherWordsBack');
    expect(view(demoBox(back, { type: 'putWordsBack' }))).toMatchObject({ text: 'My post', kept: [`${fix.text}!`] });
  });

  it('keeps an edited sample when "Put my words back" is pressed, and goes back and forth between the two', () => {
    const edited = run({ type: 'typed', text: 'My post' }, { type: 'moment', moment: fix }, { type: 'typed', text: `${fix.text}!` });
    const mine = demoBox(edited, { type: 'putWordsBack' });
    expect(view(mine)).toMatchObject({ text: 'My post', kept: [`${fix.text}!`] });
    expect(view(demoBox(mine, { type: 'putWordsBack' }))).toMatchObject({ text: `${fix.text}!`, kept: ['My post'] });
  });

  it('goes through three sets of words and loses none', () => {
    const box = run(
      { type: 'typed', text: 'A' },
      { type: 'moment', moment: fix },
      { type: 'typed', text: 'B' },
      { type: 'moment', moment: launch },
      { type: 'typed', text: 'C' },
    );
    expect(heldWords(box)).toEqual(['A', 'B']);
    const seen = new Set<string>();
    let now = box;
    for (let press = 0; press < 3; press += 1) {
      seen.add(now.text);
      now = demoBox(now, { type: 'putWordsBack' });
    }
    expect([...seen].sort()).toEqual(['A', 'B', 'C']);
  });

  it('puts back the sample last chosen, keeping the visitor\'s words', () => {
    const box = run({ type: 'moment', moment: launch }, { type: 'typed', text: 'Edited launch' }, { type: 'putSampleBack' });
    expect(view(box)).toMatchObject({ text: launch.text, kept: ['Edited launch'] });
    const own = run({ type: 'typed', text: 'Mine' }, { type: 'putSampleBack' });
    expect(view(own)).toMatchObject({ text: event.text, kept: ['Mine'] });
  });

  it('holds the same words once', () => {
    const box = run({ type: 'typed', text: 'Mine' }, { type: 'moment', moment: fix }, { type: 'putWordsBack' }, { type: 'moment', moment: launch });
    expect(heldWords(box)).toEqual(['Mine']);
  });

  it('never keeps an empty box, or a sample typed back as it was, as the visitor\'s words', () => {
    const box = run({ type: 'typed', text: '  ' }, { type: 'moment', moment: fix });
    expect(heldWords(box)).toEqual([]);
    expect(demoBoxLink(box)).toBeNull();
    const typedBack = run({ type: 'typed', text: `${event.text}!` }, { type: 'typed', text: event.text }, { type: 'moment', moment: fix });
    expect(heldWords(typedBack)).toEqual([]);
  });

  it('keeps held words while typing passes through the same words', () => {
    // Type "Hi", choose an example (Hi is held), empty the box, then type "Hi, all": typing passes through "Hi" on the way.
    const box = run({ type: 'typed', text: 'Hi' }, { type: 'moment', moment: fix }, { type: 'typed', text: '' }, { type: 'typed', text: 'Hi' }, { type: 'typed', text: 'Hi, all' });
    expect(view(box)).toMatchObject({ text: 'Hi, all', kept: ['Hi'] });
    expect(demoBoxLink(box)).toBe('putOtherWordsBack');
    expect(view(demoBox(box, { type: 'putWordsBack' }))).toMatchObject({ text: 'Hi', kept: ['Hi, all'] });
  });

  it('never offers a link that would bring back the words already in the box', () => {
    const same = run({ type: 'typed', text: 'Mine' }, { type: 'moment', moment: fix }, { type: 'typed', text: 'Mine' });
    expect(heldWords(same)).toEqual(['Mine']);
    expect(demoBoxLink(same)).toBe('putSampleBack');
    // With another set held too, the link brings that one, never the one in the box.
    const two = run({ type: 'typed', text: 'A' }, { type: 'moment', moment: fix }, { type: 'typed', text: 'B' }, { type: 'moment', moment: launch }, { type: 'typed', text: 'B' });
    expect(heldWords(two)).toEqual(['A', 'B']);
    expect(view(demoBox(two, { type: 'putWordsBack' }))).toMatchObject({ text: 'A', kept: ['B'] });
  });

  it('does nothing on "Put my words back" with nothing held', () => {
    expect(demoBox(DEMO_BOX_START, { type: 'putWordsBack' })).toBe(DEMO_BOX_START);
  });

  it('shows no link while a sample is in the box as it was', () => {
    expect(demoBoxLink(DEMO_BOX_START)).toBeNull();
    expect(demoBoxLink(run({ type: 'moment', moment: fix }))).toBeNull();
    expect(demoBoxLink(run({ type: 'typed', text: 'Mine' }))).toBe('putSampleBack');
  });

  it('reads a sample a browser put back after a reload as a sample, not as typing', () => {
    expect(demoBoxFromEarly(fix.text)).toEqual({ ...DEMO_BOX_START, text: fix.text, moment: 'fix' });
    expect(demoBoxFromEarly('Typed early')).toEqual({ ...DEMO_BOX_START, text: 'Typed early' });
    expect(isSampleText(fix.text)).toBe(true);
    expect(isSampleText('Typed early')).toBe(false);
    expect(isOwnText('Typed early')).toBe(true);
    expect(isOwnText(' ')).toBe(false);
  });

  it('loses no words of the visitor\'s on any path of up to 5 steps', () => {
    // Every sequence of 5 actions from: typing one of two texts of the visitor's, typing a sample back as it was,
    // emptying the box, each example, and both links. Each set of the visitor's words that was ever in the box is in it,
    // or held, after every step.
    const actions: DemoBoxAction[] = [
      { type: 'typed', text: 'P' },
      { type: 'typed', text: 'Q' },
      { type: 'typed', text: fix.text },
      { type: 'typed', text: '' },
      ...DEMO_MOMENTS.map((moment) => ({ type: 'moment', moment }) as const),
      { type: 'putSampleBack' },
      { type: 'putWordsBack' },
    ];
    let paths = 0;
    const walk = (box: DemoBox, written: Set<string>, depth: number) => {
      paths += 1;
      // Check every branch without constructing a Vitest matcher at each of 400,000+ steps.
      const held = heldWords(box);
      for (const words of written) assert(box.text === words || held.includes(words), 'A draft was lost');
      assert.equal(new Set(held).size, box.kept.length);
      assert(held.every(isOwnText), 'Held a sample or empty draft');
      if (depth === 0) return;
      for (const action of actions) {
        const next = demoBox(box, action);
        const seen = new Set(written);
        // Typing changes the visitor's own words in place: what they typed over is theirs to change.
        if (action.type === 'typed') {
          if (isOwnText(box.text) && !held.includes(box.text)) seen.delete(box.text);
          if (isOwnText(action.text)) seen.add(action.text);
        }
        walk(next, seen, depth - 1);
      }
    };
    walk(DEMO_BOX_START, new Set(), 5);
    expect(paths).toBeGreaterThan(10_000);
  });
});
