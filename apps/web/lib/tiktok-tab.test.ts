import { describe, expect, it } from 'vitest';
import type { AccountChoices } from '@builtiz/contracts';
import { brandedLines, checkDeclaration, checkLine, consentParts, detailsMissing, fieldToFix, joinChoices, sameTikTok, tiktokWhoLabel, withoutTikTok, withChoices } from './tiktok-tab';

const account = (over: Partial<AccountChoices> = {}): AccountChoices => ({ nickname: 'Maya', visibilities: ['SELF_ONLY'], commentsOff: false, duetOff: false, stitchOff: false, maxVideoSeconds: 600, mustBePrivate: false, ...over });

describe("TikTok's tab", () => {
  it('names who can see it in TikTok\'s own words', () => {
    expect(tiktokWhoLabel('PUBLIC_TO_EVERYONE')).toBe('Everyone');
    expect(tiktokWhoLabel('MUTUAL_FOLLOW_FRIENDS')).toBe('Friends');
    expect(tiktokWhoLabel('FOLLOWER_OF_CREATOR')).toBe('Followers');
    expect(tiktokWhoLabel('SELF_ONLY')).toBe('Only you');
  });

  it('sends the keyboard to the field still wrong once the tab has read the account, never to a line about to go', () => {
    // Review of #219: choices made for account A, the draft now on B. The tab rewrites `seenFor` for B as it draws, so
    // "other account" vanishes; focusing its line dropped the keyboard on the page.
    const joined = joinChoices([account({ visibilities: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] })])!;
    expect(fieldToFix({ visibility: 'SELF_ONLY', nicknameSeen: 'Maya', seenFor: ['a'] }, joined, ['b'], false)).toBe('visibility');
    expect(fieldToFix({ nicknameSeen: 'Maya', seenFor: ['a'] }, joined, ['b'], false)).toBe('visibility');
    // A visibility the new account does not offer is taken away, so it is the field to choose again.
    expect(fieldToFix({ visibility: 'FOLLOWER_OF_CREATOR', seenFor: ['a'] }, joined, ['b'], false)).toBe('visibility');
    expect(fieldToFix({ visibility: 'PUBLIC_TO_EVERYONE', disclose: true, seenFor: ['b'] }, joined, ['b'], false)).toBe('disclose');
    // While a post of it is live, the choices are not rewritten and the accounts are not compared.
    expect(fieldToFix({ seenFor: ['a'] }, joined, ['b'], true)).toBe('visibility');
  });

  it('joins two accounts: only what both offer, an interaction off on either is off, both names', () => {
    const joined = joinChoices([account({ visibilities: ['SELF_ONLY', 'MUTUAL_FOLLOW_FRIENDS'] }), account({ nickname: 'Studio', visibilities: ['SELF_ONLY'], commentsOff: true })]);
    expect(joined).toEqual({ nicknames: ['Maya', 'Studio'], visibilities: ['SELF_ONLY'], commentsOff: true, duetOff: false, stitchOff: false, mustBePrivate: false });
    expect(joinChoices([])).toBeNull();
    expect(joinChoices([account({ mustBePrivate: true, visibilities: [] })])?.mustBePrivate).toBe(true);
  });

  it('keeps the choices true to the account: a choice no longer offered is cleared, a turned-off one unticked, the nickname kept', () => {
    const joined = joinChoices([account({ commentsOff: true })])!;
    expect(withChoices({ visibility: 'PUBLIC_TO_EVERYONE', allowComments: true, madeWithAi: true }, joined, ['a'])).toEqual({ allowComments: false, madeWithAi: true, nicknameSeen: 'Maya', seenFor: ['a'] });
    expect(withChoices({ visibility: 'SELF_ONLY', nicknameSeen: 'Maya', seenFor: ['a'] }, joinChoices([account()])!, ['a'])).toEqual({ visibility: 'SELF_ONLY', nicknameSeen: 'Maya', seenFor: ['a'] });
  });

  it('requires a fresh audience and interactions for a new destination without losing the work', () => {
    const joined = joinChoices([account({ visibilities: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] })])!;
    const original = { visibility: 'PUBLIC_TO_EVERYONE' as const, allowComments: true, allowDuet: true, allowStitch: true,
      photoTitle: 'Night market', madeWithAi: true, disclose: true, discloseYourBrand: true };
    for (const seenFor of [undefined, ['old'], ['old','other']]) {
      const next = withChoices({ ...original, seenFor }, joined, ['old', 'new']);
      expect(next.visibility).toBeUndefined();
      expect(next).toMatchObject({ allowComments: false, allowDuet: false, allowStitch: false,
        photoTitle: 'Night market', madeWithAi: true, disclose: true, discloseYourBrand: true, seenFor: ['old', 'new'] });
      expect(withChoices(next, joined, ['old', 'new'])).toEqual(next);
    }
    expect(withChoices({ ...original, seenFor: ['a','b'] }, joined, ['b','a'])).toMatchObject(original);
    expect(withChoices({ ...original, seenFor: ['a','b'] }, joined, ['b'])).toMatchObject(original);
    expect(withChoices({ ...original, seenFor: ['a'] }, { ...joined, mustBePrivate: true }, ['a']).visibility).toBeUndefined();
  });

  it('tells the same choices from changed ones, so the tab writes only a real change', () => {
    expect(sameTikTok({ visibility: 'SELF_ONLY', nicknameSeen: 'Maya' }, { nicknameSeen: 'Maya', visibility: 'SELF_ONLY' })).toBe(true);
    expect(sameTikTok({ visibility: 'SELF_ONLY' }, { visibility: 'SELF_ONLY', nicknameSeen: 'Maya' })).toBe(false);
    expect(sameTikTok({ seenFor: ['a', 'b'] }, { seenFor: ['a', 'b'] })).toBe(true);
    expect(sameTikTok({ seenFor: ['a'] }, { seenFor: ['b'] })).toBe(false);
  });

  it('says a choice is missing only when TikTok is chosen and something stops it', () => {
    expect(detailsMissing('tiktok', {})).toBe(true);
    expect(detailsMissing('tiktok', { tiktok: { visibility: 'SELF_ONLY' } })).toBe(false);
    expect(detailsMissing('tiktok', { tiktok: { visibility: 'SELF_ONLY', discloseBranded: true } })).toBe(true);
    expect(detailsMissing('youtube', {})).toBe(true);
    expect(detailsMissing('youtube', { youtube: { videoTitle: 'A', visibility: 'public', madeForKids: false } })).toBe(false);
    expect(detailsMissing('bluesky', {})).toBe(false);
    // Disclose this post on with neither ticked, and another TikTok account than the tab read for: both show the dot.
    expect(detailsMissing('tiktok', { tiktok: { visibility: 'SELF_ONLY', disclose: true } })).toBe(true);
    expect(detailsMissing('tiktok', { tiktok: { visibility: 'SELF_ONLY', seenFor: ['a'] } }, ['a'])).toBe(false);
    expect(detailsMissing('tiktok', { tiktok: { visibility: 'SELF_ONLY', seenFor: ['a'] } }, ['b'])).toBe(true);
  });

  it("gives the Schedule dialog TikTok's row and its declaration, Branded Content's when ticked", () => {
    expect(checkLine({ visibility: 'SELF_ONLY' })).toEqual({ who: 'Only you can see it', consent: "By posting, you agree to TikTok's Music Usage Confirmation.", branded: false });
    expect(checkLine({ visibility: 'FOLLOWER_OF_CREATOR', discloseBranded: true }).consent).toBe("By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.");
    expect(checkLine({ visibility: 'PUBLIC_TO_EVERYONE' }).who).toBe('Everyone can see it');
  });

  it('leaves TikTok\'s choices out of a copy: they are made again for the post', () => {
    expect(withoutTikTok({ youtube: { videoTitle: 'A' }, tiktok: { visibility: 'SELF_ONLY' } })).toEqual({ youtube: { videoTitle: 'A' } });
    expect(withoutTikTok({ tiktok: { visibility: 'SELF_ONLY' } })).toEqual({});
  });

  it('never leaves Branded content and Only you blocking each other without a sentence (review, 15 Dec)', () => {
    // Before the audit only Only you is offered: Branded content can never be posted, so it is greyed with the reason.
    expect(brandedLines({}, ['SELF_ONLY'])).toEqual({ brandedOff: true, brandedNote: "Branded content needs a wider audience than Only you.", onlyYouNote: null });
    expect(brandedLines({ visibility: 'SELF_ONLY' }, ['SELF_ONLY']).brandedOff).toBe(true);
    // A Branded content ticked earlier still says how to choose Only you.
    expect(brandedLines({ discloseBranded: true }, ['SELF_ONLY']).onlyYouNote).toBe('Untick Branded content to choose Only you.');
    // After the audit: Only you chosen greys Branded content with the reason; Branded content ticked says why Only you is greyed.
    expect(brandedLines({ visibility: 'SELF_ONLY' }, ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])).toEqual({ brandedOff: true, brandedNote: "TikTok doesn't allow branded content that only you can see.", onlyYouNote: null });
    expect(brandedLines({ visibility: 'PUBLIC_TO_EVERYONE', discloseBranded: true }, ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])).toEqual({ brandedOff: false, brandedNote: null, onlyYouNote: 'Untick Branded content to choose Only you.' });
    expect(brandedLines({ visibility: 'PUBLIC_TO_EVERYONE' }, ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])).toEqual({ brandedOff: false, brandedNote: null, onlyYouNote: null });
  });
});

describe("TikTok's declaration, in TikTok's words with its links (Content Sharing Guidelines, 30 Nov 2026)", () => {
  const MUSIC = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
  const BRANDED = 'https://www.tiktok.com/legal/page/global/bc-policy/en';
  const said = (parts: ReturnType<typeof consentParts>) => parts.map((part) => part.text).join('');

  it('links the Music Usage Confirmation to TikTok\'s own page', () => {
    const parts = consentParts(false);
    expect(said(parts)).toBe("By posting, you agree to TikTok's Music Usage Confirmation.");
    expect(parts.filter((part) => part.href)).toEqual([{ text: 'Music Usage Confirmation', href: MUSIC }]);
  });

  it('with Branded content, links the Branded Content Policy too', () => {
    const parts = consentParts(true);
    expect(said(parts)).toBe("By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation.");
    expect(parts.filter((part) => part.href)).toEqual([
      { text: 'Branded Content Policy', href: BRANDED },
      { text: 'Music Usage Confirmation', href: MUSIC },
    ]);
  });

  it('says the same words as the line the check carries', () => {
    expect(said(consentParts(true))).toBe(checkLine({ discloseBranded: true }).consent);
    expect(said(consentParts(false))).toBe(checkLine({}).consent);
  });
});

describe("TikTok's declaration in the check", () => {
  it('shows only when the check shows TikTok going, whatever is ticked (a failed TikTok post unticked, then "Try again" on another network)', () => {
    expect(checkDeclaration([{ network: 'bluesky' }], { visibility: 'SELF_ONLY' })).toBeNull();
    expect(checkDeclaration([], { visibility: 'SELF_ONLY' })).toBeNull();
    expect(checkDeclaration([{ network: 'bluesky' }, { network: 'tiktok' }], { visibility: 'SELF_ONLY' })).toEqual(checkLine({ visibility: 'SELF_ONLY' }));
  });
});
