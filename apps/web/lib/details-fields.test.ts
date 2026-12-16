import { tiktokDetailsProblem, youtubeDetailsProblem } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { fieldOf, shownAsWrong } from './details-fields';

describe('a network choice that stops Schedule, tied to its field', () => {
  it("sends YouTube's problems to the field they are about", () => {
    expect(fieldOf({ network: 'youtube', problem: youtubeDetailsProblem({})! })).toBe('title');
    expect(fieldOf({ network: 'youtube', problem: youtubeDetailsProblem({ videoTitle: 'x'.repeat(101) })! })).toBe('title');
    expect(fieldOf({ network: 'youtube', problem: youtubeDetailsProblem({ videoTitle: 'a <b>' })! })).toBe('title');
    expect(fieldOf({ network: 'youtube', problem: youtubeDetailsProblem({ videoTitle: 'Launch' })! })).toBe('visibility');
    expect(fieldOf({ network: 'youtube', problem: youtubeDetailsProblem({ videoTitle: 'Launch', visibility: 'public' })! })).toBe('kids');
  });

  it("sends TikTok's problems to the field they are about", () => {
    expect(fieldOf({ network: 'tiktok', problem: tiktokDetailsProblem({})! })).toBe('visibility');
    expect(fieldOf({ network: 'tiktok', problem: tiktokDetailsProblem({ visibility: 'PUBLIC_TO_EVERYONE', disclose: true })! })).toBe('disclose');
    expect(fieldOf({ network: 'tiktok', problem: tiktokDetailsProblem({ visibility: 'SELF_ONLY', discloseBranded: true })! })).toBe('visibility');
    expect(fieldOf({ network: 'tiktok', problem: tiktokDetailsProblem({ visibility: 'PUBLIC_TO_EVERYONE', photoTitle: 'x'.repeat(91) })! })).toBe('title');
    expect(fieldOf({ network: 'tiktok', problem: tiktokDetailsProblem({ visibility: 'PUBLIC_TO_EVERYONE', seenFor: [] }, ['8f1c2c0e-1f1a-4c55-9d38-0b4b8f9f0f11'])! })).toBe('group');
  });

  it('keeps an answer not given yet quiet until Schedule is refused for it', () => {
    expect(shownAsWrong('title_missing', false)).toBe(false);
    expect(shownAsWrong('visibility_missing', false)).toBe(false);
    expect(shownAsWrong('made_for_kids_missing', false)).toBe(false);
    expect(shownAsWrong('disclosure_unticked', false)).toBe(false);
    expect(shownAsWrong('title_missing', true)).toBe(true);
  });

  it('shows a value the network refuses as wrong at once', () => {
    expect(shownAsWrong('title_too_long', false)).toBe(true);
    expect(shownAsWrong('title_characters', false)).toBe(true);
    expect(shownAsWrong('branded_only_you', false)).toBe(true);
    expect(shownAsWrong('photo_title_too_long', false)).toBe(true);
  });
});
