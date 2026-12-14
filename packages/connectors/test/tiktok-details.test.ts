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

  it('Disclose this post switched on with neither ticked stops the post, wherever it is checked (review, 14 Dec)', () => {
    expect(tiktokDetailsProblem({ ...chosen, disclose: true })).toBe('disclosure_unticked');
    expect(tiktokDetailsProblem({ ...chosen, disclose: true, discloseYourBrand: true })).toBeNull();
    expect(tiktokDetailsProblem({ ...chosen, disclose: false })).toBeNull();
    expect(readTikTokDraft({ disclose: true })?.disclose).toBe(true);
  });

  it('belongs to the TikTok accounts its tab was read for: another account is checked in the tab first (review, 14 Dec)', () => {
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    expect(tiktokDetailsProblem({ ...chosen, seenFor: [A] }, [A])).toBeNull();
    expect(tiktokDetailsProblem({ ...chosen, seenFor: [A] }, [B])).toBe('other_account');
    expect(tiktokDetailsProblem(chosen, [A])).toBe('other_account');
    expect(tiktokDetailsSentence('other_account')).toEqual({ reason: "TikTok's choices were made for another TikTok account.", more: "Open TikTok's tab to check them for this account, then schedule the post." });
    expect(readTikTokDraft({ seenFor: [A, 7, 'not-an-id'] })?.seenFor).toEqual([A]);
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
