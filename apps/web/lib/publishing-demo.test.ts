import { expect, it } from 'vitest';
import { choices, resetVersion, startTrial, tailorTrial, toggleTrial, trialPosts } from './publishing-demo';

it('only shows prewritten versions for an explicitly chosen story', () => {
  const trial = startTrial();
  expect(trialPosts(trial).map(post => post.sample)).toEqual([true, true]);
  expect(trialPosts({ ...trial, story: 'own' }).map(post => post.text)).toEqual([trial.source, trial.source]);
});

it('keeps edits tied to their destination and requires review after the main post changes', () => {
  let trial = tailorTrial(startTrial(), 'bluesky', 'Edited version');
  trial = toggleTrial(toggleTrial(trial, 'bluesky'), 'bluesky');
  trial = { ...trial, source: 'New details', story: 'own' };
  expect(trialPosts(trial).map(post => [post.text, post.needsReview])).toEqual([['New details', false], ['Edited version', true]]);
  expect(trialPosts(tailorTrial(trial, 'bluesky', 'Still typing'))[1]?.needsReview).toBe(true);
  expect(trialPosts(tailorTrial(trial, 'bluesky', 'Approved', false))[1]?.needsReview).toBe(false);
  expect(trialPosts(resetVersion(trial, 'bluesky'))[1]?.text).toBe('New details');
});

it('handles all open destinations and excludes previews', () => {
  let trial = startTrial();
  for (const network of choices) if (!trial.networks.includes(network)) trial = toggleTrial(trial, network);
  expect(trialPosts(trial)).toHaveLength(choices.length);
  expect(toggleTrial(trial, 'instagram')).toBe(trial);
  expect(toggleTrial(trial, 'youtube')).toBe(trial);
  for (const text of [' ', 'a'.repeat(301)]) {
    expect(trialPosts(tailorTrial(trial, 'bluesky', text))[0]?.problem).toBeTruthy();
  }
});
