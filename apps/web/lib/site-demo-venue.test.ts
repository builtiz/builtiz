import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DemoSchedule } from '@/components/site/demo-schedule';
import { DEMO_BOX_START, SAMPLE_POST, type DemoBox } from './site-demo';
import { changeVersion, SAMPLE_TIMES, schedulePosts } from './site-demo-schedule';
import { applyDemoVenueChange, demoVenueChanges } from './site-demo-venue';

const sample = schedulePosts(SAMPLE_POST, {}, ['linkedin', 'discord']);
const changes = demoVenueChanges(sample);
const linkedIn = changes.find(({ network }) => network === 'linkedin')!;
const discord = changes.find(({ network }) => network === 'discord')!;

it('previews the same literal correction independently inside each sample version', () => {
  expect(changes.map(({ network }) => network)).toEqual(['linkedin', 'discord']);
  for (const { before, after } of changes) {
    expect(before).toContain('library steps');
    expect(after).toBe(before.replace('library steps', 'east gate'));
  }
  expect(linkedIn.after).not.toBe(discord.after);
});

it('only applies the checked post and preserves the shared draft and other network edits', () => {
  const box: DemoBox = { ...DEMO_BOX_START, versions: { bluesky: 'A shorter invite' } };
  const changed = applyDemoVenueChange(box, [discord], 'apply');
  expect(changed.text).toBe(SAMPLE_POST);
  expect(changed.versions).toEqual({ discord: { venue: discord }, bluesky: 'A shorter invite' });
  expect(applyDemoVenueChange(changed, [discord], 'undo')).toEqual(box);
});

it('applies both selections together without changing typed versions or accepting stale text', () => {
  const corrected = applyDemoVenueChange(DEMO_BOX_START, changes, 'apply');
  expect(corrected.versions).toEqual({ linkedin: { venue: linkedIn }, discord: { venue: discord } });
  const box: DemoBox = { ...DEMO_BOX_START, versions: { discord: 'Crew changed the meetup. Check the library steps.' } };
  expect(applyDemoVenueChange(box, changes, 'apply').versions).toEqual({ ...box.versions, linkedin: { venue: linkedIn } });
  expect(applyDemoVenueChange(box, [{ ...linkedIn, after: 'Copy the crew post' }], 'apply')).toBe(box);
  const typed = { ...box, text: 'Meet at the library steps to talk through our budget.' };
  expect(applyDemoVenueChange(typed, changes, 'apply')).toBe(typed);
});

it('keeps manual edits made after applying the correction when undo is used', () => {
  const corrected = applyDemoVenueChange(DEMO_BOX_START, changes, 'apply');
  const later = { ...corrected, versions: { ...corrected.versions, discord: `${discord.after} Bring ID.` } };
  expect(applyDemoVenueChange(later, changes, 'undo').versions).toEqual({ discord: `${discord.after} Bring ID.` });
});

const schedule = {
  posts: sample,
  time: SAMPLE_TIMES[0],
  photoWalk: true,
  reviewing: false,
  onClose() {},
  onTime() {},
  onChoose() {},
  onChange() {},
  onReview() {},
  onVenueChange() {},
};

it('offers an optional sample change with the destinations unchecked', () => {
  const markup = renderToStaticMarkup(createElement(DemoSchedule, schedule));
  expect(markup).toContain('Try a change to the photo walk');
  expect(markup.match(/type="checkbox"/g)).toHaveLength(2);
  expect(markup).not.toContain('checked=""');
  expect(markup).toContain('Update LinkedIn post');
  expect(markup).toContain('Update Discord post');
  expect(renderToStaticMarkup(createElement(DemoSchedule, { ...schedule, photoWalk: false }))).not.toContain('Try a change to the photo walk');
});

it('reopens with undo for applied venue changes and never treats matching typed text as an applied change', () => {
  const corrected = applyDemoVenueChange(DEMO_BOX_START, changes, 'apply');
  const reopen = (box: DemoBox) => renderToStaticMarkup(createElement(DemoSchedule, {
    ...schedule, posts: schedulePosts(box.text, box.versions, ['linkedin', 'discord']),
  }));
  expect(reopen(corrected)).toContain('Undo venue change');
  const manual = { ...corrected, versions: changeVersion(corrected.versions, 'discord', discord.after) };
  const undone = applyDemoVenueChange(manual, changes, 'undo');
  expect(undone.versions).toEqual({ discord: discord.after });
  expect(reopen(undone)).not.toContain('Undo venue change');
  expect(applyDemoVenueChange(corrected, changes, 'undo')).toEqual(DEMO_BOX_START);
});

it('can open directly to one selected version and offers individual copying in review', () => {
  const markup = renderToStaticMarkup(createElement(DemoSchedule, { ...schedule, initialEdit: 'discord' }));
  expect(markup).toContain('aria-label="Discord post"');
  expect(markup).not.toContain('aria-label="LinkedIn post"');
  const review = renderToStaticMarkup(createElement(DemoSchedule, { ...schedule, reviewing: true }));
  expect(review).toContain('Copy post for LinkedIn');
  expect(review).toContain('Copy post for Discord');
  expect(review).toContain('Preview only. Nothing was scheduled.');
});
