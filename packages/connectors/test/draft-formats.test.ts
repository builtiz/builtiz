import { describe, expect, it } from 'vitest';
import { imageProblems, imagesByChoice, NETWORKS, type Network, type RuledImage } from '../src/rules.js';

const still: RuledImage = { id: 'still', contentType: 'image/jpeg', description: 'A sample still' };
const second: RuledImage = { ...still, id: 'second' };
const animation: RuledImage = { id: 'animation', contentType: 'image/gif', description: 'A sample animation' };
const clip: RuledImage = { id: 'clip', contentType: 'video/mp4', description: '', durationMs: 5_000 };

const formats: ReadonlyArray<{ name: string; media: readonly RuledImage[]; acceptedBy: readonly Network[] }> = [
  { name: 'text only', media: [], acceptedBy: ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord'] },
  { name: 'a photo', media: [still], acceptedBy: ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'tiktok', 'instagram'] },
  { name: 'two photos', media: [still, second], acceptedBy: ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'tiktok', 'instagram'] },
  { name: 'an animated GIF alone', media: [animation], acceptedBy: ['linkedin', 'x', 'mastodon', 'telegram', 'discord'] },
  { name: 'a photo and an animated GIF', media: [still, animation], acceptedBy: ['mastodon', 'discord'] },
  { name: 'a video', media: [clip], acceptedBy: ['youtube', 'instagram'] },
  { name: 'a draft with a photo and a video', media: [still, clip], acceptedBy: ['youtube'] },
];

describe.each(formats)('the default media selection for $name', ({ media, acceptedBy }) => {
  it.each(NETWORKS)('checks whether the draft fits %s', (network) => {
    const selected = imagesByChoice(network, media);
    // YouTube selects the video. Other destinations must check the submitted combination.
    expect(selected).toEqual(network === 'youtube' ? media.filter((file) => file === clip) : media);
    const problems = imageProblems(network, selected, 'A sample caption');
    if (acceptedBy.includes(network)) {
      expect(problems).toEqual([]);
    } else {
      expect(problems.length).toBeGreaterThan(0);
    }
  });
});
