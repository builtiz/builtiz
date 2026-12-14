import { describe, expect, it } from 'vitest';
import { readTikTokDetails, readTikTokDraft, tiktokConsentLine, tiktokDetailsProblem, tiktokDetailsSentence, tiktokDetailsToSend, TIKTOK_PHOTO_TITLE_MAX } from '../src/rules.ts';

/** Choices a person could have made in TikTok's tab: Only you, nothing else turned on. */
const chosen = { visibility: 'SELF_ONLY', allowComments: false, allowDuet: false, allowStitch: false, discloseYourBrand: false, discloseBranded: false, madeWithAi: false, photoTitle: '', nicknameSeen: 'Maya' } as const;

describe("TikTok's choices as the draft holds them", () => {
  it('has no default for who can see it: a draft without it cannot be scheduled, and says what to do', () => {
    expect(tiktokDetailsProblem(undefined)).toBe('visibility_missing');
    expect(tiktokDetailsProblem({})).toBe('visibility_missing');
    expect(tiktokDetailsProblem({ ...chosen, visibility: undefined })).toBe('visibility_missing');
    expect(tiktokDetailsSentence('visibility_missing')).toEqual({ reason: 'Choose who can see it on TikTok.', more: "Choose it in TikTok's tab, then schedule the post." });
    expect(tiktokDetailsProblem(chosen)).toBeNull();
  });

  it('Disclose this post needs Your brand or Branded content; Branded content is never Only you', () => {
    expect(tiktokDetailsProblem({ ...chosen, discloseYourBrand: true })).toBeNull();
    expect(tiktokDetailsProblem({ ...chosen, visibility: 'PUBLIC_TO_EVERYONE', discloseBranded: true })).toBeNull();
    // TikTok: "Branded content visibility cannot be set to private."
    expect(tiktokDetailsProblem({ ...chosen, discloseBranded: true })).toBe('branded_only_you');
    expect(tiktokDetailsSentence('branded_only_you').reason).toBe("TikTok doesn't allow branded content that only you can see.");
  });

  it("counts a photo title in TikTok's UTF-16 units: 90 fit, 91 don't, and an emoji counts two", () => {
    expect(TIKTOK_PHOTO_TITLE_MAX).toBe(90);
    expect(tiktokDetailsProblem({ ...chosen, photoTitle: 'a'.repeat(90) })).toBeNull();
    expect(tiktokDetailsProblem({ ...chosen, photoTitle: 'a'.repeat(91) })).toBe('photo_title_too_long');
    expect(tiktokDetailsProblem({ ...chosen, photoTitle: `${'a'.repeat(89)}🎉` })).toBe('photo_title_too_long');
  });

  it('reads only known fields of the right type from a client, and keeps nothing else', () => {
    expect(readTikTokDraft({ visibility: 'SELF_ONLY', allowComments: true, extra: 'x', allowDuet: 'yes' })).toEqual({ visibility: 'SELF_ONLY', allowComments: true });
    expect(readTikTokDraft({ visibility: 'EVERYONE' })).toEqual({});
    expect(readTikTokDraft('SELF_ONLY')).toBeNull();
    expect(readTikTokDraft([])).toBeNull();
  });

  it('goes to the post in the names the connector reads, and the connector reads it back the same', () => {
    const sent = tiktokDetailsToSend({ ...chosen, allowComments: true, photoTitle: 'Launch day' });
    expect(sent).toEqual({ visibility: 'SELF_ONLY', allow_comments: true, allow_duet: false, allow_stitch: false, disclose_your_brand: false, disclose_branded: false, made_with_ai: false, photo_title: 'Launch day', nickname_seen: 'Maya' });
    expect(readTikTokDetails(sent)).toEqual(sent);
    // An unchosen flag is off: TikTok's guidelines say none is turned on by default.
    expect(tiktokDetailsToSend({ visibility: 'SELF_ONLY' })).toMatchObject({ allow_comments: false, disclose_branded: false, made_with_ai: false, photo_title: '' });
    expect(tiktokDetailsToSend({ ...chosen, visibility: undefined })).toBeNull();
  });

  it("says TikTok's own declaration, word for word, and names the Branded Content Policy only when it applies", () => {
    expect(tiktokConsentLine(false)).toBe("By posting, you agree to TikTok's Music Usage Confirmation.");
    expect(tiktokConsentLine(true)).toBe("By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.");
  });
});
