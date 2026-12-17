import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Demo } from '@/components/site/demo';
import { demoOverview, demoStates, DEMO_MOMENTS, SAMPLE_POST } from './site-demo';
import { changeVersion, NO_VERSIONS, previewText, schedulePosts, showSchedule, switchDraft } from './site-demo-schedule';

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
    const versions = schedulePosts(sample.text, NO_VERSIONS);
    expect(versions.every((post) => !post.problem)).toBe(true);
    expect(new Set(versions.map((post) => post.text)).size).toBe(3);
  }
});

it('keeps shared words live except where a network has its own', () => {
  const edited = changeVersion(NO_VERSIONS, 'bluesky', 'Short version');
  const next = switchDraft(edited, 'First', 'Second', true);
  const posts = schedulePosts('Second', next);
  expect(posts.map((post) => post.text)).toEqual(['Short version', 'Second', 'Second']);
  expect(previewText('threads', 'Second', posts)).toBe('Second');
  expect(previewText('bluesky', 'Second', posts)).toBe('Short version');
  const reset = changeVersion(next, 'bluesky', null);
  const restored = schedulePosts('Second', reset)[0]!;
  expect(restored).toMatchObject({ text: 'Second', previous: 'Short version', own: false });
  expect(schedulePosts('Second', changeVersion(reset, 'bluesky', restored.previous!))[0]?.text).toBe('Short version');
  expect(schedulePosts(SAMPLE_POST, changeVersion(NO_VERSIONS, 'bluesky', null))[0]?.text).toBe(SAMPLE_POST);
});

it('restores sample and visitor edits independently as the visitor goes back and forth', () => {
  const sample = changeVersion(NO_VERSIONS, 'linkedin', 'Edited sample');
  const personal = switchDraft(sample, SAMPLE_POST, 'My release', true);
  expect(schedulePosts('My release', personal).every((post) => post.text === 'My release')).toBe(true);
  const updated = changeVersion(personal, 'discord', 'For the channel');
  const back = switchDraft(updated, 'My release', SAMPLE_POST, false);
  expect(schedulePosts(SAMPLE_POST, back)[1]?.text).toBe('Edited sample');
  const restored = switchDraft(back, SAMPLE_POST, 'My release', false);
  expect(schedulePosts('My release', restored).map((post) => post.text)).toEqual(['My release', 'My release', 'For the channel']);
});

it('does not take a held version while typing a longer draft that starts with the same words', () => {
  const first = changeVersion(NO_VERSIONS, 'discord', 'Just for Discord');
  const sample = switchDraft(first, 'Hi', SAMPLE_POST, false);
  const prefix = switchDraft(sample, SAMPLE_POST, 'Hi', true);
  const longer = switchDraft(prefix, 'Hi', 'Hi, all', true);
  expect(schedulePosts('Hi, all', longer).every((post) => post.text === 'Hi, all')).toBe(true);
  const back = switchDraft(longer, 'Hi, all', 'Hi', false);
  expect(schedulePosts('Hi', back)[2]?.text).toBe('Just for Discord');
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
