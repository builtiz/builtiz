import { IMAGE_DESCRIPTION_MAX, DRAFT_IMAGES_MAX, imageProblems, imagesByChoice, imagesFor, NETWORKS, RULES, type RuledImage } from '@builtiz/connectors/rules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Every network that takes words alone takes images now; X stands in for one that does not, in this file only, so that
// rule keeps its tests (YouTube takes no images, but needs a video first).
const xRules = RULES.x as { images?: unknown };
const xImages = xRules.images;
beforeAll(() => {
  xRules.images = undefined;
});
afterAll(() => {
  xRules.images = xImages;
});
const without = 'x' as const;

const image = (id: string, over: Partial<RuledImage> = {}): RuledImage => ({ id, contentType: 'image/jpeg', description: '', ...over });
const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => image(id));

describe('imagesFor: which of a draft\'s images a network gets', () => {
  it('gives the first ones, up to the most the network takes, in the draft\'s order', () => {
    expect(imagesFor('test', six).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('gives the ones the person picked, still in the draft\'s order and never more than the most', () => {
    expect(imagesFor('test', six, ['f', 'b']).map((i) => i.id)).toEqual(['b', 'f']);
    expect(imagesFor('test', six, ['f', 'e', 'd', 'c', 'b']).map((i) => i.id)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('falls back to the first ones when nothing is picked, or the picked ones are gone', () => {
    expect(imagesFor('test', six, []).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(imagesFor('test', six, null).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(imagesFor('test', six, ['gone']).map((i) => i.id)).toEqual([]);
  });

  it('gives a network that takes no images yet none', () => {
    expect(imagesFor(without, six)).toEqual([]);
  });
});

describe('imagesByChoice: a network\'s choice among a draft\'s images', () => {
  it('gives the first ones with no choice or `first`, the ticked ones with `chosen`, and none with `none`', () => {
    expect(imagesByChoice('test', six).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(imagesByChoice('test', six, { mode: 'first' }).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(imagesByChoice('test', six, { mode: 'chosen', mediaIds: ['f', 'b'] }).map((i) => i.id)).toEqual(['b', 'f']);
    expect(imagesByChoice('test', six, { mode: 'none' })).toEqual([]);
  });

  it('gives a network that posts no images yet all of them, so the check can say so, and none once the person chose none', () => {
    expect(imagesByChoice(without, six)).toHaveLength(6);
    expect(imageProblems(without, imagesByChoice(without, six), 'Words.')).toEqual([{ kind: 'not_taken' }]);
    expect(imagesByChoice(without, six, { mode: 'none' })).toEqual([]);
  });
});

describe('imageProblems: what stops a network taking a post\'s images', () => {
  it('finds nothing wrong with images that fit, or with no images', () => {
    expect(imageProblems('test', [image('a', { description: 'A cat' }), image('b')], 'Hello')).toEqual([]);
    expect(imageProblems('test', [], 'x'.repeat(5000))).toEqual([]);
  });

  it('says a network does not take images yet, and nothing else about it', () => {
    expect(imageProblems(without, [image('a', { description: 'x'.repeat(9999) })], 'Hello')).toEqual([{ kind: 'not_taken' }]);
  });

  it('counts images over the most', () => {
    expect(imageProblems('test', six.slice(0, 5), '')).toEqual([{ kind: 'too_many', max: 4, count: 5 }]);
  });

  it('refuses a long alt text with its place and its count, as a person sees characters', () => {
    const family = '👨‍👩‍👧‍👦';
    expect(imageProblems('test', [image('a'), image('b', { description: family.repeat(100) })], '')).toEqual([]);
    expect(imageProblems('test', [image('a'), image('b', { description: family.repeat(101) })], '')).toEqual([{ kind: 'description_too_long', position: 2, max: 100, length: 101 }]);
  });

  it('takes one GIF alone where the network shows a GIF by itself', () => {
    const gif = image('g', { contentType: 'image/gif' });
    expect(imageProblems('test', [gif], '')).toEqual([]);
    expect(imageProblems('test', [image('a'), gif], '')).toEqual([{ kind: 'gif_not_alone' }]);
  });

  it('refuses a photo longer than the network\'s shape allows (Telegram: 20 to 1), with its place; never a GIF, or one of unknown size', () => {
    expect(imageProblems('telegram', [image('a', { width: 2000, height: 100 })], '')).toEqual([]);
    expect(imageProblems('telegram', [image('a', { width: 800, height: 600 }), image('b', { width: 100, height: 2001 })], '')).toEqual([{ kind: 'shape_not_taken', position: 2, max: 20 }]);
    expect(imageProblems('telegram', [image('g', { contentType: 'image/gif', width: 4000, height: 100 })], '')).toEqual([]);
    expect(imageProblems('telegram', [image('a')], '')).toEqual([]);
    expect(imageProblems('discord', [image('a', { width: 4000, height: 100 })], '')).toEqual([]);
  });

  it('counts a Telegram caption with images at 1,024, as Telegram counts (UTF-16 units)', () => {
    expect(imageProblems('telegram', [image('a')], 'x'.repeat(1024))).toEqual([]);
    expect(imageProblems('telegram', [image('a')], '🚀'.repeat(513))).toEqual([{ kind: 'text_too_long', max: 1024, length: 1026 }]);
  });

  it('counts the words against the shorter limit a post with images has', () => {
    expect(imageProblems('test', [image('a')], 'x'.repeat(200))).toEqual([]);
    expect(imageProblems('test', [image('a')], 'x'.repeat(201))).toEqual([{ kind: 'text_too_long', max: 200, length: 201 }]);
  });

  it('keeps Builtiz\'s own caps at or under every network that takes images', () => {
    for (const network of NETWORKS) {
      const rules = RULES[network].images;
      if (!rules) continue;
      expect(rules.max, network).toBeGreaterThan(0);
      if (rules.descriptionMax !== null) expect(rules.descriptionMax, network).toBeLessThanOrEqual(IMAGE_DESCRIPTION_MAX);
    }
    expect(DRAFT_IMAGES_MAX).toBe(10);
  });
});

describe('a video on a draft (the video base): no network posts one until its own video slice', () => {
  const video: RuledImage = { id: 'v', contentType: 'video/mp4', description: '' };
  const photo: RuledImage = { id: 'p', contentType: 'image/jpeg', description: '' };

  /** The networks that post no video yet: every one but YouTube, which posts only a video. */
  const noVideo = NETWORKS.filter((network) => !RULES[network].video);

  it('leaves out every network that posts no video, with or without images beside it, so a video is never sent as an image', () => {
    expect(noVideo).not.toContain('youtube');
    for (const network of noVideo) {
      expect(imageProblems(network, imagesByChoice(network, [video]), 'Words.')).toEqual([{ kind: 'video_not_taken' }]);
      expect(imageProblems(network, imagesByChoice(network, [photo, video]), 'Words.')[0]).toEqual({ kind: 'video_not_taken' });
    }
  });

  it('a network set to post the words alone takes the draft as it is', () => {
    // A network that needs a video or images (TikTok) says so rather than taking the words alone.
    for (const network of noVideo) expect(imageProblems(network, imagesByChoice(network, [video], { mode: 'none' }), 'Words.')).toEqual(RULES[network].needsMedia ? [{ kind: 'media_needed' }] : []);
  });

  it('YouTube takes the video and leaves the images, and without a video it is left out', () => {
    expect(imagesByChoice('youtube', [photo, video])).toEqual([video]);
    expect(imageProblems('youtube', imagesByChoice('youtube', [photo, video]), 'Words.')).toEqual([]);
    expect(imageProblems('youtube', imagesByChoice('youtube', [video], { mode: 'none' }), 'Words.')).toEqual([{ kind: 'video_needed' }]);
    expect(imageProblems('youtube', imagesByChoice('youtube', [photo]), 'Words.')).toEqual([{ kind: 'video_needed' }]);
  });

  it('a video after as many images as the network takes still leaves it out, never cut off quietly', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) => image(id));
    expect(imageProblems('bluesky', imagesByChoice('bluesky', [...four, video]), 'Words.')).toEqual([{ kind: 'video_not_taken' }]);
  });

  it('a network choosing only the images takes them without the video', () => {
    const bluesky = imagesByChoice('bluesky', [photo, video], { mode: 'chosen', mediaIds: ['p'] });
    expect(bluesky.map((one) => one.id)).toEqual(['p']);
    expect(imageProblems('bluesky', bluesky, 'Words.')).toEqual([]);
  });
});
