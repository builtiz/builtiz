import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Demo } from '@/components/site/demo';
import { DemoHeader } from '@/components/site/demo-destinations';
import { CopyDemoPost, DemoSchedule } from '@/components/site/demo-schedule';
import { RULES } from '@builtiz/connectors/rules';
import { liveNetworkNames } from './site-claims';
import { siteMap } from './site-map';
import { demoBox, demoNetworks, demoBoxLink, demoOverview, demoStates, DEMO_BOX_START, DEMO_MOMENTS, LIMITS_SAMPLE_POST, SAMPLE_POST, NO_VERSIONS, type DemoBox } from './site-demo';
import { SCHEDULE_NETWORKS, canPreviewSchedule, changeVersion, previewText, schedulePosts, showSchedule } from './site-demo-schedule';

it('shows the live phone summary before the shared box, with one announcement', () => {
  const markup = renderToStaticMarkup(createElement(Demo, { intro: null }));
  const overview = demoOverview(demoStates(SAMPLE_POST));
  expect(markup.split('<textarea')[0]).toContain(`Fits ${overview.fits} of ${overview.all.length} previews`);
  expect(markup.match(/aria-live="polite"/g)).toHaveLength(1);
  expect(markup).toContain('Try a schedule');
  expect(markup).not.toContain('Review schedule');
});

it('removes copy controls in assistant mode and keeps them in standalone demos', () => {
  const copy = createElement(CopyDemoPost, { name: 'LinkedIn', text: SAMPLE_POST });
  const renderMode = (writing: boolean) => renderToStaticMarkup(createElement(DemoHeader.Provider, {
    value: { writing, pickers: null, paidAvailable: false, pickPair: () => {} },
  }, copy));
  expect(renderMode(false)).toBe('');
  expect(renderMode(true)).toContain('Copy post for LinkedIn');
  expect(renderToStaticMarkup(copy)).toContain('Copy post for LinkedIn');
});

it('offers distinct, short versions for each tailored example on live networks only', () => {
  expect(showSchedule).toBe(true);
  const posts = schedulePosts(SAMPLE_POST, NO_VERSIONS);
  expect(posts.map((post) => post.network)).toEqual(['bluesky', 'linkedin', 'discord']);
  expect(new Set(posts.map((post) => post.text)).size).toBe(3);
  for (const sample of DEMO_MOMENTS) {
    if (sample.text === LIMITS_SAMPLE_POST) continue;
    const versions = schedulePosts(sample.text, NO_VERSIONS, sample.pair ?? undefined);
    expect(versions.every((post) => !post.problem)).toBe(true);
    expect(new Set(versions.map((post) => post.text)).size).toBe(versions.length);
  }
});

it('keeps Test limits unchanged through preview and editing, including the over-limit destinations', () => {
  const pair = ['linkedin', 'discord'] as const;
  const posts = schedulePosts(LIMITS_SAMPLE_POST, NO_VERSIONS, pair);
  for (const post of posts) {
    expect(post.text).toBe(LIMITS_SAMPLE_POST);
    expect(previewText(post.network, LIMITS_SAMPLE_POST, posts)).toBe(post.text);
  }
  const edited = changeVersion(NO_VERSIONS, 'discord', 'Shorter announcement');
  expect(schedulePosts(LIMITS_SAMPLE_POST, edited, pair).map((post) => post.text)).toEqual([LIMITS_SAMPLE_POST, 'Shorter announcement']);
  const tooLong = schedulePosts(LIMITS_SAMPLE_POST, NO_VERSIONS, ['bluesky', 'x']);
  expect(tooLong.map((post) => post.problem)).toEqual(['3 characters over', '10 characters over']);
});

it('keeps every sample, link and schedule card consistent with what visitors can use', () => {
  const cards = demoNetworks().map((card) => card.network);
  for (const network of SCHEDULE_NETWORKS) expect(cards).toContain(network);

  const texts = DEMO_MOMENTS.flatMap(({ text, pair }) => [text, ...schedulePosts(text, NO_VERSIONS, pair).map((post) => post.text)]);
  const live = liveNetworkNames();
  // The milestone sample explicitly says six and lists all six names.
  expect(live).toHaveLength(6);
  const milestone = DEMO_MOMENTS.find((sample) => sample.id === 'milestone')!;
  const list = schedulePosts(milestone.text, NO_VERSIONS).find((post) => post.network === 'discord')!.text;
  for (const name of live) expect(list).toContain(name);

  const pages = siteMap().map((page) => page.href);
  for (const text of texts) {
    const words = text.split(/[^a-zA-Z]+/);
    for (const { name } of Object.values(RULES)) {
      if (words.includes(name)) expect(live, text).toContain(name);
    }
    for (const [link] of text.matchAll(/https?:\/\/[^\s]+/g)) {
      const url = new URL(link);
      if (url.href === 'https://example.com/tips') continue; // The newsletter example uses a fictional article link.
      expect(url.origin).toBe('https://builtiz.com');
      expect(pages, text).toContain(url.pathname);
    }
  }
});

it('keeps shared words live except where a network has its own', () => {
  const first = demoBox(DEMO_BOX_START, { type: 'typed', text: 'First' });
  const edited = editVersion(first, 'bluesky', 'Short version');
  const next = demoBox(edited, { type: 'typed', text: 'Second' });
  const posts = schedulePosts(next.text, next.versions);
  expect(posts.map((post) => post.text)).toEqual(['Short version', 'Second', 'Second']);
  expect(previewText('threads', 'Second', posts)).toBe('Second');
  expect(previewText('bluesky', 'Second', posts)).toBe('Short version');
  const reset = changeVersion(next.versions, 'bluesky', null);
  const restored = schedulePosts('Second', reset)[0]!;
  expect(restored).toMatchObject({ text: 'Second', previous: 'Short version', own: false });
  expect(schedulePosts('Second', changeVersion(reset, 'bluesky', restored.previous!))[0]?.text).toBe('Short version');
  expect(schedulePosts(SAMPLE_POST, changeVersion(NO_VERSIONS, 'bluesky', null))[0]?.text).toBe(SAMPLE_POST);
});

it('restores sample and visitor edits independently as the visitor goes back and forth', () => {
  const sample = editVersion(DEMO_BOX_START, 'linkedin', 'Edited sample');
  const personal = demoBox(sample, { type: 'typed', text: 'My release' });
  expect(schedulePosts(personal.text, personal.versions).every((post) => post.text === 'My release')).toBe(true);
  const updated = editVersion(personal, 'discord', 'For the channel');
  const back = demoBox(updated, { type: 'putSampleBack' });
  expect(schedulePosts(back.text, back.versions)[1]?.text).toBe('Edited sample');
  const restored = demoBox(back, restore);
  expect(schedulePosts(restored.text, restored.versions).map((post) => post.text)).toEqual(['My release', 'My release', 'For the channel']);
});

it('does not take a held version while typing a longer draft that starts with the same words', () => {
  const first = editVersion(demoBox(DEMO_BOX_START, { type: 'typed', text: 'Hi' }), 'discord', 'Just for Discord');
  const sample = demoBox(first, { type: 'putSampleBack' });
  const prefix = demoBox(sample, { type: 'typed', text: 'Hi' });
  const longer = demoBox(prefix, { type: 'typed', text: 'Hi, all' });
  expect(schedulePosts(longer.text, longer.versions).every((post) => post.text === 'Hi, all')).toBe(true);
  const back = demoBox(longer, restore);
  expect(back.text).toBe('Hi');
  expect(schedulePosts(back.text, back.versions)[2]?.text).toBe('Just for Discord');
});

it('distinguishes a prewritten example from a visitor edit, including after undo', () => {
  const example = schedulePosts(SAMPLE_POST, NO_VERSIONS)[2]!;
  expect(example.sample).toBe(true);
  const edited = changeVersion(NO_VERSIONS, 'discord', 'My version');
  expect(schedulePosts(SAMPLE_POST, edited)[2]).toMatchObject({ own: true, sample: false });
  const reset = changeVersion(NO_VERSIONS, 'discord', null, example.text);
  const shared = schedulePosts(SAMPLE_POST, reset)[2]!;
  expect(shared).toMatchObject({ own: false, sample: false });
  const restored = changeVersion(reset, 'discord', shared.previous!);
  expect(schedulePosts(SAMPLE_POST, restored)[2]?.sample).toBe(true);
});

it('uses network counts and blocks blank or long words but allows folds', () => {
  const versions = changeVersion(NO_VERSIONS, 'discord', ' \n ');
  const posts = schedulePosts('😀'.repeat(301), versions);
  expect(posts.map((post) => post.problem)).toEqual(['1 character over', null, 'Add some text.']);
  expect(posts[1]?.note.tone).toBe('folds');
  expect(schedulePosts('😀'.repeat(1001), NO_VERSIONS)[2]?.problem).toBe('2 characters over');
});

function editVersion(box: DemoBox, network: Parameters<typeof changeVersion>[1], text: string) {
  return { ...box, versions: changeVersion(box.versions, network, text) };
}

const fix = { type: 'moment', moment: DEMO_MOMENTS[1]! } as const;
const restore = { type: 'putWordsBack' } as const;

it('restores all three handwritten versions even when the shared box was empty', () => {
  let draft = demoBox(DEMO_BOX_START, { type: 'typed', text: '' });
  draft = editVersion(draft, 'bluesky', 'My Bluesky post');
  draft = editVersion(draft, 'linkedin', 'My LinkedIn post');
  draft = editVersion(draft, 'discord', 'My Discord post');
  const sample = demoBox(draft, fix);
  expect(demoBoxLink(sample)).toBe('putWordsBack');
  const back = demoBox(sample, restore);
  expect(back.text).toBe('');
  const posts = schedulePosts(back.text, back.versions);
  expect(posts.map((post) => post.text)).toEqual(['My Bluesky post', 'My LinkedIn post', 'My Discord post']);
  expect(posts.every((post) => !post.problem)).toBe(true);
});

it('restores each draft that had the same shared words and different network versions', () => {
  const typed = { type: 'typed', text: 'Same title' } as const;
  let draft = demoBox(DEMO_BOX_START, typed);
  draft = editVersion(draft, 'discord', 'First Discord');
  draft = demoBox(demoBox(draft, fix), typed);
  draft = editVersion(draft, 'discord', 'Second Discord');
  const newest = demoBox(demoBox(draft, fix), restore);
  expect(schedulePosts(newest.text, newest.versions)[2]?.text).toBe('Second Discord');
  expect(demoBoxLink(newest)).toBe('putOtherWordsBack');
  const oldest = demoBox(newest, restore);
  expect(schedulePosts(oldest.text, oldest.versions)[2]?.text).toBe('First Discord');
  const again = demoBox(oldest, restore);
  expect(schedulePosts(again.text, again.versions)[2]?.text).toBe('Second Discord');
});


it('uses only the selected schedule destinations and retains each network edit', () => {
  const shared = 'Public invitation at 9 AM';
  const crew = 'Crew setup at 8:45 AM';
  const versions = changeVersion(NO_VERSIONS, 'telegram', crew);
  const selected = schedulePosts(shared, versions, ['telegram', 'bluesky']);
  expect(selected.map(({ network, text }) => [network, text])).toEqual([
    ['telegram', crew],
    ['bluesky', shared],
  ]);
  expect(schedulePosts(shared, versions, ['mastodon', 'bluesky']).map(({ text }) => text)).toEqual([shared, shared]);
  expect(schedulePosts(shared, versions, ['bluesky', 'telegram'])[1]?.text).toBe(crew);
});


it('checks the selected pair for schedule availability', () => {
  expect(canPreviewSchedule(['mastodon', 'linkedin'])).toBe(true);
  expect(canPreviewSchedule(['threads', 'linkedin'])).toBe(false);
  expect(canPreviewSchedule([])).toBe(false);
});

it('opens the workshop and map with distinct editable versions for their audiences', () => {
  for (const id of ['workshop', 'map']) {
    const sample = DEMO_MOMENTS.find((moment) => moment.id === id)!;
    const posts = schedulePosts(sample.text, NO_VERSIONS, sample.pair);
    expect(posts.map((post) => post.network)).toEqual(id === 'workshop' ? ['telegram', 'discord'] : ['bluesky', 'linkedin']);
    expect(posts[0]!.text).not.toEqual(posts[1]!.text);
    expect(posts.map(({ audience }) => audience)).toEqual(id === 'workshop' ? ['Workshop attendees', 'Workshop mentors'] : ['Daily riders', 'Transit planners']);
    expect(schedulePosts(sample.text, { [posts[0]!.network]: 'My version' }, sample.pair)[0]?.audience).toBeUndefined();
    expect(schedulePosts('My shared post', NO_VERSIONS, sample.pair).every(({ audience }) => !audience)).toBe(true);
    expect(posts.every((post) => !post.problem && post.text !== sample.text)).toBe(true);
  }
});

it('restores each visitor draft with its original pair after switching samples', () => {
  const moment = DEMO_MOMENTS.find((sample) => sample.id === 'workshop')!;
  const first = demoBox({ ...DEMO_BOX_START, text: 'First draft', pair: ['bluesky', 'linkedin'] }, { type: 'moment', moment });
  const second = demoBox({ ...first, text: 'Second draft', pair: ['telegram', 'discord'] }, { type: 'putSampleBack' });
  const back = demoBox(second, { type: 'putWordsBack' });
  expect(back).toMatchObject({ text: 'Second draft', pair: ['telegram', 'discord'] });
  expect(demoBox(back, { type: 'putWordsBack' })).toMatchObject({ text: 'First draft', pair: ['bluesky', 'linkedin'] });
});

it('requires explicit review of tailored versions after main words change', () => {
  const first = 'Our workshop starts at 10 am.';
  const changed = 'Our workshop now starts at noon.';
  const crew = 'Crew, arrive at 9:30 for the 10 am workshop.';
  const withCrew = changeVersion(NO_VERSIONS, 'discord', crew, '', first);
  const withBoth = changeVersion(withCrew, 'linkedin', 'Workshop at 10 am', '', first);
  const posts = schedulePosts(changed, withBoth, ['linkedin', 'discord']);
  expect(posts.map(({ needsReview }) => needsReview)).toEqual([true, true]);
  expect(posts[1]?.text).toBe(crew);
  expect(schedulePosts(first, withBoth, ['linkedin', 'discord']).every((post) => !post.needsReview)).toBe(true);

  const typed = changeVersion(withBoth, 'discord', 'Crew, arrive at 11:30 for the noon workshop.', crew, changed, true);
  expect(schedulePosts(changed, typed, ['discord'])[0]?.needsReview).toBe(true);

  const confirmed = changeVersion(typed, 'discord', 'Crew, arrive at 11:30 for the noon workshop.', crew, changed);
  expect(schedulePosts(changed, confirmed, ['discord'])[0]).toMatchObject({
    needsReview: false,
    text: 'Crew, arrive at 11:30 for the noon workshop.',
  });
  expect(schedulePosts(changed, confirmed, ['linkedin'])[0]?.needsReview).toBe(true);

  const reset = changeVersion(confirmed, 'linkedin', null, '', changed);
  expect(schedulePosts(changed, reset, ['linkedin'])[0]).toMatchObject({ text: changed, needsReview: false });
  const previous = schedulePosts(changed, reset, ['linkedin'])[0]!.previous!;
  const undo = changeVersion(reset, 'linkedin', previous, '', changed);
  expect(schedulePosts(changed, undo, ['linkedin'])[0]).toMatchObject({
    text: 'Workshop at 10 am',
    needsReview: true,
  });
  expect(schedulePosts('A later change.', confirmed, ['discord'])[0]?.needsReview).toBe(true);
});

it('preserves tailored sample edits when typing new main words and when returning to the sample', () => {
  const custom = changeVersion(NO_VERSIONS, 'discord', 'Crew, bring your cameras.', '', SAMPLE_POST);
  const sample = { ...DEMO_BOX_START, versions: custom };
  const changed = demoBox(sample, { type: 'typed', text: 'The photo walk moved.' });
  const posts = schedulePosts(changed.text, changed.versions, ['linkedin', 'discord']);
  expect(posts[0]).toMatchObject({ text: changed.text, needsReview: false });
  expect(posts[1]).toMatchObject({ text: 'Crew, bring your cameras.', needsReview: true });
  const restored = demoBox(changed, { type: 'putSampleBack' });
  expect(schedulePosts(restored.text, restored.versions, ['discord'])[0]).toMatchObject({
    text: 'Crew, bring your cameras.',
    needsReview: false,
  });
});

it('blocks the schedule button for a stale version, showing both ways to review it', () => {
  const versions = changeVersion(NO_VERSIONS, 'discord', 'Crew arrive at 10 am.', '', 'Meet at 10 am.');
  const markup = renderToStaticMarkup(createElement(DemoSchedule, {
    posts: schedulePosts('Meet at noon.', versions, ['linkedin', 'discord']),
    initialEdit: null,
    time: '9:00 AM',
    photoWalk: false,
    reviewing: false,
    onClose() {},
    onTime() {},
    onChoose() {},
    onChange() {},
    onReview() {},
    onVenueChange() {},
  }));
  expect(markup).toContain('Your main post changed. Check the details in your Discord version.');
  expect(markup).toContain('Keep my version');
  expect(markup).toContain('Use main post');
  expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Review schedule/);
});
