import { afterEach, expect, it } from 'vitest';
import { DEMO_BOX_START, DEMO_TEXT_MAX, SAMPLE_POST, demoBox } from './site-demo';
import { schedulePosts } from './site-demo-schedule';
import { clearPreview, estimateLink, readPreview, rememberPreview, takeTransfer, transferPreview } from './site-preview';

afterEach(clearPreview);
const pair = { first: 'bluesky', second: 'linkedin' } as const;

it('hands off two edits once, keeping source changes visible even after a very long original', () => {
  transferPreview({ ...pair, text: 'Noon', versions: { bluesky: '10 am', linkedin: 'Noon' }, basedOn: { bluesky: 'a'.repeat(70000) } });
  const moved = takeTransfer()!;
  const posts = schedulePosts(moved.text, moved.versions, moved.pair);
  expect(posts.map(p => [p.text, p.needsReview])).toEqual([['10 am', true], ['Noon', false]]);
  expect(takeTransfer()).toBeUndefined();
  expect(estimateLink(...moved.pair)).toBe('/pricing?first=bluesky&second=linkedin#plan-fit');
});

it('never substitutes a prewritten example or trims a checker version', () => {
  transferPreview({ ...pair, text: SAMPLE_POST, versions: { bluesky: SAMPLE_POST, linkedin: '' } });
  const moved = takeTransfer()!;
  expect(schedulePosts(moved.text, moved.versions, moved.pair).map(p => p.text)).toEqual([SAMPLE_POST, '']);
  transferPreview({ ...pair, text: 'hi', versions: { linkedin: 'x'.repeat(DEMO_TEXT_MAX + 1) } });
  expect(takeTransfer()).toBeUndefined();
});

it('keeps the old work recoverable across transfers and clears both current and pending text on reset', () => {
  const draft = demoBox(DEMO_BOX_START, { type: 'typed', text: 'Previous text' });
  rememberPreview({ draft, pair: ['linkedin', 'discord'], time: '9:00 AM', scheduling: true });
  transferPreview({ ...pair, text: 'Next', versions: {} });
  const restored = demoBox(takeTransfer()!, { type: 'putWordsBack' });
  expect(restored.text).toBe('Previous text');
  expect(restored.pair).toEqual(['linkedin', 'discord']);
  transferPreview({ ...pair, text: 'Changed', versions: {} });
  clearPreview();
  expect(readPreview()).toBeUndefined();
  expect(takeTransfer()).toBeUndefined();
});
