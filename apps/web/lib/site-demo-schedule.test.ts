import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Demo } from '@/components/site/demo';
import { RULES } from '@builtiz/connectors/rules';
import { liveNetworkNames } from './site-claims';
import { siteMap } from './site-map';
import { demoBox, demoNetworks, demoBoxLink, demoOverview, demoStates, DEMO_BOX_START, DEMO_MOMENTS, SAMPLE_POST, NO_VERSIONS, type DemoBox } from './site-demo';
import { SCHEDULE_NETWORKS, canPreviewSchedule, changeVersion, previewText, schedulePosts, showSchedule } from './site-demo-schedule';
import { PUBLIC_USE_CASE_EXAMPLES } from './public-use-case-examples';

it('shows the live phone summary before the shared box, with one announcement', () => {
  const markup = renderToStaticMarkup(createElement(Demo, { intro: null }));
  const overview = demoOverview(demoStates(SAMPLE_POST));
  expect(markup.split('<textarea')[0]).toContain(`Fits ${overview.fits} of ${overview.all.length} previews`);
  expect(markup.match(/aria-live="polite"/g)).toHaveLength(1);
  expect(markup).toContain('Try a schedule');
  expect(markup).not.toContain('Review schedule');
});

it('offers three distinct, short release versions on live networks only', () => {
  expect(showSchedule).toBe(true);
  const posts = schedulePosts(SAMPLE_POST, NO_VERSIONS);
  expect(posts.map((post) => post.network)).toEqual(['bluesky', 'linkedin', 'discord']);
  expect(new Set(posts.map((post) => post.text)).size).toBe(3);
  for (const sample of DEMO_MOMENTS) {
    const paired = PUBLIC_USE_CASE_EXAMPLES.find((example) => example.id === sample.id);
    const destinations = paired?.versions.map(({ network }) => network);
    const versions = schedulePosts(sample.text, NO_VERSIONS, destinations);
    expect(versions.every((post) => !post.problem)).toBe(true);
    expect(new Set(versions.map((post) => post.text)).size).toBe(versions.length);
  }
});

it('keeps every sample, link and schedule card consistent with what visitors can use', () => {
  const cards = demoNetworks().map((card) => card.network);
  for (const network of SCHEDULE_NETWORKS) expect(cards).toContain(network);

  const texts = DEMO_MOMENTS.flatMap(({ text }) => [text, ...schedulePosts(text, NO_VERSIONS).map((post) => post.text)]);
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


it('uses both exact audience versions for every paired sample', () => {
  for (const example of PUBLIC_USE_CASE_EXAMPLES) {
    const moment = DEMO_MOMENTS.find(({ id }) => id === example.id);
    expect(moment?.text).toBe(example.versions[0].text);
    const posts = schedulePosts(moment!.text, NO_VERSIONS, example.versions.map(({ network }) => network));
    expect(posts.map(({ network, text }) => ({ network, text }))).toEqual(
      example.versions.map(({ network, text }) => ({ network, text })),
    );
    expect(posts.every(({ sample }) => sample)).toBe(true);
  }
});


it('restores the sample context with an edited audience draft', () => {
  const workshop = DEMO_MOMENTS.find(({ id }) => id === 'workshop-time-change')!;
  const transit = DEMO_MOMENTS.find(({ id }) => id === 'transit-map-release')!;
  const own = demoBox(DEMO_BOX_START, { type: 'typed', text: 'My own draft' });
  let workshopDraft = demoBox(own, { type: 'moment', moment: workshop });
  workshopDraft = editVersion(workshopDraft, 'discord', 'Keep the mentor version');
  workshopDraft = demoBox(workshopDraft, { type: 'typed', text: 'Updated attendee version' });
  const otherSample = demoBox(workshopDraft, { type: 'moment', moment: transit });
  const restored = demoBox(otherSample, restore);
  expect(restored).toMatchObject({ moment: 'workshop-time-change', text: 'Updated attendee version' });
  expect(restored.versions.discord).toBe('Keep the mentor version');
});
