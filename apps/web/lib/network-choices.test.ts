import { describe, expect, it } from 'vitest';
import type { AttachedMedia, NetworkDetails, SocialAccount } from '@builtiz/contracts';
import { countLine, fixesFor, fixWords, railNetworks } from './network-rail';
import { chipStates } from './post-targets';
import { mainButton, whatFits } from './schedule-actions';

/**
 * A network's own choices (TikTok's who can see it, YouTube's title and audience) leave it out until they are made,
 * as the API refuses a press without them: the button, the rail and the check never invite a press that is refused.
 * Seen on the first live TikTok post (15 Dec): "Schedule on TikTok" was pressable before who can see it was chosen.
 */

type Account = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>;
const acc = (id: string, network: Account['network']): Account => ({ id, network, handle: id, name: id, state: 'connected' });
const TT = acc('tt', 'tiktok');
const SKY = acc('sky', 'bluesky');
const YT = acc('yt', 'youtube');
const photo: AttachedMedia = { id: 'p1', kind: 'image', url: '/api/media/p1/file', description: '', contentType: 'image/jpeg', width: 1080, height: 1920, bytes: 200_000 };
const video: AttachedMedia = { id: 'v1', kind: 'video', url: '/api/media/v1/file', description: '', contentType: 'video/mp4', width: 1080, height: 1920, bytes: 2_000_000, durationMs: 20_000 };
const draft = (networkDetails: NetworkDetails, media: AttachedMedia[] = [photo]) => ({ text: 'Launch day.', versions: {}, media, networkDetails });
const CHOSEN: NonNullable<NetworkDetails['tiktok']> = { visibility: 'SELF_ONLY', nicknameSeen: 'tt', seenFor: ['tt'] };

describe("TikTok's choices before Schedule", () => {
  it('without who can see it, TikTok is left out with the sentence the API answers, and the button is not pressable', () => {
    const fit = whatFits([TT], draft({}));
    expect(fit.targets).toEqual([]);
    expect(fit.left.map((row) => row.reason)).toEqual(['Choose who can see it on TikTok.']);
    const button = mainButton({ chosen: [TT], connected: 1, draft: draft({}), now: false });
    expect(button.disabled).toBe(true);
    expect(button.description).toBe('Choose who can see it on TikTok.');
  });

  it('once chosen, TikTok goes', () => {
    const button = mainButton({ chosen: [TT], connected: 1, draft: draft({ tiktok: CHOSEN }), now: false });
    expect(button).toMatchObject({ disabled: false, label: 'Schedule on TikTok' });
  });

  it('with another network chosen, the others go and TikTok is named as left out', () => {
    const button = mainButton({ chosen: [SKY, TT], connected: 2, draft: draft({}), now: false });
    expect(button).toMatchObject({ disabled: false, label: 'Schedule on Bluesky' });
  });

  it("the rail marks TikTok to choose, and its one fix opens TikTok's tab", () => {
    const marks = railNetworks(chipStates([SKY, TT], ['sky', 'tt'], []), draft({}), []);
    const tiktok = marks.find((one) => one.network === 'tiktok')!;
    expect(tiktok.problem).toMatchObject({ kind: 'details', leftOut: true, sentence: 'Choose who can see it on TikTok.', accounts: ['tt'] });
    expect(tiktok.tag).toBe('Choose');
    expect(fixesFor(tiktok, 2)).toEqual(['choose']);
    expect(fixWords('choose', 'tiktok')).toBe('Choose for TikTok');
    expect(countLine(marks)).toEqual({ line: '@sky on Bluesky', leftOut: 1 });
  });

  it('choices read for another TikTok account leave this one out too', () => {
    const fit = whatFits([TT], draft({ tiktok: { ...CHOSEN, seenFor: ['other'] } }));
    expect(fit.left.map((row) => row.reason)).toEqual(["TikTok's choices were made for another TikTok account."]);
  });

  it('a draft read without its choices (the Calendar) is not judged on them', () => {
    expect(whatFits([TT], { text: 'Launch day.', versions: {}, media: [photo] }).targets).toEqual([TT]);
  });
});

describe("YouTube's choices before Schedule", () => {
  it('without a title, YouTube is left out with the sentence the API answers', () => {
    const fit = whatFits([YT], draft({}, [video]));
    expect(fit.left.map((row) => row.reason)).toEqual(['YouTube needs a title for the video.']);
  });
});

describe('a refused Schedule names the tab that fixes it', () => {
  it("names YouTube's or TikTok's tab when its own choices are why nothing can go", () => {
    expect(mainButton({ chosen: [YT], connected: 1, draft: draft({}, [video]), now: false }).fixIn).toBe('youtube');
    expect(mainButton({ chosen: [TT], connected: 1, draft: draft({}), now: false }).fixIn).toBe('tiktok');
  });

  it('names none when something else is why, or when the post can go', () => {
    expect(mainButton({ chosen: [SKY], connected: 1, draft: { ...draft({}), text: 'x'.repeat(400) }, now: false }).fixIn).toBeNull();
    expect(mainButton({ chosen: [TT], connected: 1, draft: draft({ tiktok: CHOSEN }), now: false }).fixIn).toBeNull();
    expect(mainButton({ chosen: [], connected: 1, draft: draft({}), now: false }).fixIn).toBeNull();
  });
});
