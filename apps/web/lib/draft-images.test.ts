import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttachedMedia, MediaChoices } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { canTickMore, descriptionCount, descriptionLimit, imageFixesFor, imageFixWords, imageLeftSentence, imageProblemOn, imagesOn, previewMedia, needsImageTab, smallPicture, postsFirst, undescribedLine, withFirstImages, withoutImages, withoutVideos, withTick } from './draft-images';
import { fixesFor, fixWords, leftOutOf, railNetworks } from './network-rail';
import { chipStates } from './post-targets';
import { mainButton, whatFits, type TargetAccount } from './schedule-actions';

// Every live network takes images now; Threads stands in for one that does not, here only, so that rule keeps its tests.
const threads = RULES.threads as { images?: unknown };
const threadsImages = threads.images;
beforeAll(() => {
  threads.images = undefined;
});
afterAll(() => {
  threads.images = threadsImages;
});

const image = (id: string, over: Partial<AttachedMedia> = {}): AttachedMedia => ({ id, kind: 'image', url: `/api/media/${id}/file`, description: '', contentType: 'image/jpeg', width: 40, height: 30, bytes: 1000, ...over });
const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => image(id));
const account = (network: TargetAccount['network'], id = network): TargetAccount => ({ id, network, handle: `me-on-${network}`, name: `Me on ${network}`, state: 'connected' });
const ids = (images: readonly AttachedMedia[]) => images.map((one) => one.id);
const draft = (media: AttachedMedia[], mediaChoices: MediaChoices = {}, text = 'Shipped today.') => ({ text, versions: {}, media, mediaChoices });

describe('which images a network posts', () => {
  it('the first ones it takes, the ticked ones, or none', () => {
    expect(ids(imagesOn('bluesky', { media: six }))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(imagesOn('bluesky', { media: six, mediaChoices: { bluesky: { mode: 'chosen', mediaIds: ['f', 'b'] } } }))).toEqual(['b', 'f']);
    expect(imagesOn('bluesky', { media: six, mediaChoices: { bluesky: { mode: 'none' } } })).toEqual([]);
    expect(imagesOn('bluesky', {})).toEqual([]);
  });

  it('previews the media of the exact delivery, including an empty or missing older delivery list', () => {
    const posts = [
      { network: 'bluesky' as const, socialAccount: { id: 'studio', handle: 'studio.example', name: 'Studio', network: 'bluesky' as const, state: 'connected' as const }, media: [image('studio')] },
      { network: 'bluesky' as const, socialAccount: { id: 'personal', handle: 'personal.example', name: 'Personal', network: 'bluesky' as const, state: 'connected' as const }, media: [image('personal')] },
      { network: 'bluesky' as const, socialAccount: { id: 'empty', handle: 'empty.example', name: 'Empty', network: 'bluesky' as const, state: 'connected' as const } },
    ];
    expect(ids(previewMedia({ media: six }, posts, 'personal', 'bluesky', false))).toEqual(['personal']);
    expect(previewMedia({ media: six }, posts, 'empty', 'bluesky', false)).toEqual([]);
    expect(ids(previewMedia({ media: six }, posts, 'personal', 'bluesky', true))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a tick adds or takes one image, in the draft\'s order; the last one unticked posts the words alone', () => {
    const start = { media: six };
    const without = withTick(start, 'bluesky', 'b', false);
    expect(without).toEqual({ bluesky: { mode: 'chosen', mediaIds: ['a', 'c', 'd'] } });
    const swapped = withTick({ media: six, mediaChoices: without }, 'bluesky', 'f', true);
    expect(swapped).toEqual({ bluesky: { mode: 'chosen', mediaIds: ['a', 'c', 'd', 'f'] } });
    expect(canTickMore('bluesky', { media: six, mediaChoices: swapped })).toBe(false);
    expect(canTickMore('bluesky', { media: six, mediaChoices: without })).toBe(true);
    expect(withTick({ media: [image('a')] }, 'bluesky', 'a', false)).toEqual({ bluesky: { mode: 'none' } });
    expect(withFirstImages(withoutImages({}, 'x'), 'x')).toEqual({});
  });
});

describe('what the screen says about a network and its images', () => {
  it('a network that takes fewer posts the first ones, said once, until it has a choice of its own', () => {
    expect(postsFirst(['bluesky', 'threads'], { media: six })).toEqual([{ network: 'bluesky', count: 4, words: 'Bluesky posts the first 4 images' }]);
    expect(postsFirst(['bluesky'], { media: six.slice(0, 4) })).toEqual([]);
    expect(postsFirst(['bluesky'], { media: six, mediaChoices: { bluesky: { mode: 'chosen', mediaIds: ['a'] } } })).toEqual([]);
  });

  it('a network gets a tab when it takes fewer than the draft holds, or has a choice of its own', () => {
    expect(needsImageTab('bluesky', { media: six })).toBe(true);
    expect(needsImageTab('bluesky', { media: six.slice(0, 4) })).toBe(false);
    expect(needsImageTab('threads', { media: six })).toBe(false);
    expect(needsImageTab('threads', { media: six, mediaChoices: { threads: { mode: 'none' } } })).toBe(true);
    expect(needsImageTab('bluesky', { media: [] })).toBe(false);
  });

  it('a description counts against the shortest limit among the networks that get that image', () => {
    const max = RULES.bluesky.images!.descriptionMax!;
    expect(descriptionLimit(['bluesky', 'threads'], { media: six }, 'a')).toBe(max);
    // The fifth image does not go to Bluesky, so its limit does not apply.
    expect(descriptionLimit(['bluesky', 'threads'], { media: six }, 'e')).toBeNull();
    expect(descriptionCount('A chart', max)).toEqual({ words: `7 of ${max.toLocaleString('en-US')}`, over: false });
    expect(descriptionCount('d'.repeat(max + 1), max).over).toBe(true);
    expect(descriptionCount('A chart', null)).toEqual({ words: '7', over: false });
  });

  it('images with no description are said once before Schedule, counting only images that go out', () => {
    expect(undescribedLine(['bluesky'], { media: six })).toBe('4 images have no description');
    expect(undescribedLine(['bluesky'], { media: [image('a')] })).toBe('1 image has no description');
    expect(undescribedLine(['bluesky'], { media: [image('a', { description: 'A chart' })] })).toBeNull();
    expect(undescribedLine(['bluesky'], { media: six, mediaChoices: { bluesky: { mode: 'none' } } })).toBeNull();
    // Telegram shows no description: nothing to add for it alone; with Bluesky too, the line counts Bluesky's.
    expect(undescribedLine(['telegram'], { media: [image('a')] })).toBeNull();
    expect(undescribedLine(['telegram', 'bluesky'], { media: [image('a')] })).toBe('1 image has no description');
  });
});

describe('Schedule leaves out a network whose images cannot go, and posts the others', () => {
  it('a network that posts no images yet is left out with its reason, and Bluesky still goes', () => {
    const plan = whatFits([account('bluesky'), account('threads')], draft([image('a')]));
    expect(plan.targets.map((one) => one.network)).toEqual(['bluesky']);
    expect(plan.left).toEqual([{ account: account('threads'), reason: "Builtiz can't post images on Threads yet.", image: { kind: 'not_taken' } }]);
    expect(mainButton({ chosen: [account('bluesky'), account('threads')], connected: 2, draft: draft([image('a')]), now: false }).label).toBe('Schedule on Bluesky');
  });

  it('"Post on Threads without images" sends the words alone there', () => {
    const plan = whatFits([account('bluesky'), account('threads')], draft([image('a')], withoutImages({}, 'threads')));
    expect(plan.targets.map((one) => one.network)).toEqual(['bluesky', 'threads']);
    expect(plan.left).toEqual([]);
  });

  it('too many images is never a reason: the first ones post', () => {
    expect(whatFits([account('bluesky')], draft(six)).left).toEqual([]);
  });

  it('a description too long for one network leaves that network out, with the image named', () => {
    const long = image('b', { description: 'd'.repeat(RULES.bluesky.images!.descriptionMax! + 40) });
    const plan = whatFits([account('bluesky')], draft([image('a'), long]));
    expect(plan.left[0]!.reason).toBe("Image 2's description is 40 over for Bluesky.");
    expect(imageFixesFor(plan.left[0]!.image!)).toEqual(['shorten']);
  });

  it('a GIF where the network takes none leaves it out, with "Choose for Bluesky"', () => {
    const plan = whatFits([account('bluesky')], draft([image('a'), image('g', { contentType: 'image/gif' })]));
    expect(plan.left[0]!.reason).toBe("Bluesky doesn't take GIFs.");
    expect(imageFixesFor(plan.left[0]!.image!).map((fix) => imageFixWords(fix, 'bluesky'))).toEqual(['Choose for Bluesky']);
  });

  it('images and no words is a post where the images go, and nothing to post where they do not', () => {
    const wordless = draft([image('a')], {}, '');
    expect(whatFits([account('bluesky')], wordless).targets).toHaveLength(1);
    expect(mainButton({ chosen: [account('bluesky')], connected: 1, draft: wordless, now: false })).toMatchObject({ label: 'Schedule on Bluesky', disabled: false });
    // On Threads the images do not go: its reason is the images, and without them there is nothing to post.
    expect(whatFits([account('threads')], wordless).left[0]!.reason).toBe("Builtiz can't post images on Threads yet.");
    expect(whatFits([account('threads')], draft([image('a')], withoutImages({}, 'threads'), '')).left[0]!.reason).toBe('Write something first.');
  });

  it('words over the limit are said before the images: one reason at a time', () => {
    const plan = whatFits([account('x')], draft([image('a')], {}, 'w'.repeat(300)));
    expect(plan.left[0]!.reason).toBe('X is 20 characters over, so this will not post there.');
    expect(plan.left[0]!.image).toBeUndefined();
  });

  it('the test network says its image rule in words', () => {
    expect(imageLeftSentence('test', imageProblemOn('test', { media: [image('a'), image('g', { contentType: 'image/gif' })] }, 'Words.')!)).toBe('On Test network, a GIF must be the only image.');
  });
});

describe('the rail: a network left out for its images, and its fix', () => {
  const rail = (media: AttachedMedia[], mediaChoices: MediaChoices = {}) => {
    const accounts = [account('bluesky'), account('threads')].map((one) => ({ ...one, avatarUrl: null, status: 'connected' as const }));
    return railNetworks(chipStates(accounts as never, ['bluesky', 'threads'], []) as never, draft(media, mediaChoices), []);
  };

  it('says why under the mark and offers "Post on Threads without images"', () => {
    const left = leftOutOf(rail([image('a')]));
    expect(left.map((one) => [one.network, one.tag, one.problem?.sentence])).toEqual([['threads', 'Images', "Builtiz can't post images on Threads yet."]]);
    expect(fixesFor(left[0]!, 2).map((fix) => fixWords(fix, 'threads'))).toEqual(['Post on Threads without images']);
  });

  it('is not left out once it posts the words alone', () => {
    expect(leftOutOf(rail([image('a')], { threads: { mode: 'none' } }))).toEqual([]);
  });
});

describe('the strip as plain rules', () => {
  it('a network that needs something about its images gets a tab, in the networks\' order', async () => {
    const { tabsWithImages } = await import('./draft-images');
    expect(tabsWithImages(['shared'], ['threads', 'bluesky'], { media: six })).toEqual(['shared', 'bluesky']);
    expect(tabsWithImages(['shared', 'threads'], ['bluesky', 'threads'], { media: six })).toEqual(['shared', 'bluesky', 'threads']);
    expect(tabsWithImages(['shared'], ['bluesky'], { media: six.slice(0, 4) })).toEqual(['shared']);
    expect(tabsWithImages(['shared'], ['threads'], { media: six, mediaChoices: { threads: { mode: 'none' } } })).toEqual(['shared', 'threads']);
  });

  it('a post differs once its images, their order or a description are not what its network takes now', async () => {
    const { imagesDiffer } = await import('./draft-images');
    const post = { network: 'bluesky' as const, media: six.slice(0, 4) };
    expect(imagesDiffer(post, { media: six })).toBe(false);
    expect(imagesDiffer(post, { media: [six[1]!, six[0]!, ...six.slice(2)] })).toBe(true);
    expect(imagesDiffer(post, { media: [image('a', { description: 'A cat' }), ...six.slice(1)] })).toBe(true);
    expect(imagesDiffer(post, { media: six, mediaChoices: { bluesky: { mode: 'none' } } })).toBe(true);
    expect(imagesDiffer({ network: 'bluesky', media: [] }, { media: [] })).toBe(false);
    // A post read from a list carries no images: never called changed for that alone.
    expect(imagesDiffer({ network: 'bluesky' }, { media: six })).toBe(false);
  });

  it('an image moves to a place, and one removed goes back where it was', async () => {
    const { movedImage, withImageAt } = await import('./draft-images');
    expect(ids(movedImage(six, 'c', 0))).toEqual(['c', 'a', 'b', 'd', 'e', 'f']);
    expect(ids(movedImage(six, 'a', 5))).toEqual(['b', 'c', 'd', 'e', 'f', 'a']);
    expect(ids(movedImage(six, 'a', 6))).toEqual(ids(six));
    expect(ids(movedImage(six, 'a', -1))).toEqual(ids(six));
    expect(ids(movedImage(six, 'zz', 2))).toEqual(ids(six));
    const five = six.filter((one) => one.id !== 'c');
    expect(ids(withImageAt(five, six[2]!, 2))).toEqual(ids(six));
    expect(ids(withImageAt(six, six[2]!, 0))).toEqual(ids(six));
    expect(ids(withImageAt([], six[2]!, 4))).toEqual(['c']);
  });

  it('says each change in words', async () => {
    const m = await import('./draft-images');
    expect(m.tileName(2, 4, '')).toBe('Image 2 of 4, no description');
    expect(m.tileName(2, 4, ' A cat ')).toBe('Image 2 of 4, described: A cat');
    expect(m.tickName(2, 'bluesky')).toBe('Image 2, goes to Bluesky');
    expect(m.notOn('bluesky')).toBe('Not on Bluesky');
    expect(m.addedSaid('photo.png', 3, 6)).toBe('photo.png added, image 3 of 6');
    expect(m.movedSaid(3, 2, 6)).toBe('Image 3 moved to place 2 of 6');
    expect(m.removedWords(3)).toBe('Image 3 removed.');
    expect(m.sheetTitle(2, 4)).toBe('Image 2 of 4');
    expect([m.dropWords(1), m.dropWords(3), m.dropWords(0)]).toEqual(['Drop to add 1 image', 'Drop to add 3 images', 'Drop to add images']);
    expect([m.fullWords(10, 10), m.fullWords(9, 10)]).toEqual(['10 of 10 images', null]);
  });
});

describe('a post that holds a video, on a network that takes no video yet', () => {
  const video = (id: string) => image(id, { kind: 'video', contentType: 'video/mp4', durationMs: 7000 });

  it('"Post on Bluesky without the video" keeps its images, and Bluesky is no longer left out', () => {
    const held = draft([image('a'), video('v'), image('b')]);
    expect(imageProblemOn('bluesky', held, held.text)).toEqual({ kind: 'video_not_taken' });
    const choices = withoutVideos(held, 'bluesky');
    expect(imagesOn('bluesky', { ...held, mediaChoices: choices }).map((one) => one.id)).toEqual(['a', 'b']);
    expect(imageProblemOn('bluesky', { ...held, mediaChoices: choices }, held.text)).toBeNull();
  });

  it('a video among more images than the network takes: it posts the first images it takes, none of them lost to the video', () => {
    const held = draft([video('v'), ...['a', 'b', 'c', 'd', 'e'].map((id) => image(id))]);
    expect(imageProblemOn('bluesky', held, held.text)).toEqual({ kind: 'video_not_taken' });
    const choices = withoutVideos(held, 'bluesky');
    expect(imagesOn('bluesky', { ...held, mediaChoices: choices }).map((one) => one.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('with only a video, the network posts the words alone', () => {
    expect(withoutVideos(draft([video('v')]), 'bluesky')).toEqual({ bluesky: { mode: 'none' } });
  });
});

describe('the picture a tile or a preview shows', () => {
  it('is the small copy, never the stored file, when the file has one', () => {
    expect(smallPicture(image('a', { smallUrl: '/api/media/a/small' }))).toBe('/api/media/a/small');
    expect(smallPicture(image('v', { kind: 'video', smallUrl: '/api/media/v/small' }))).toBe('/api/media/v/small');
  });

  it('is the stored image for a file answered before small copies existed, and nothing for a video without one', () => {
    expect(smallPicture(image('a'))).toBe('/api/media/a/file');
    expect(smallPicture(image('v', { kind: 'video' }))).toBeNull();
  });
});
