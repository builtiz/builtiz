import type { TikTokDetailsProblem, YoutubeDetailsProblem } from '@builtiz/connectors/rules';

/**
 * Where a network's own choices are wrong, in its tab: the field the sentence sits under, the field the keyboard goes
 * to when Schedule refuses or "Choose" is pressed, and whether the sentence is drawn as a refusal yet.
 *
 * A value the network refuses (a title too long, branded content only you can see) is red at once. An answer not
 * given yet (no title, who can watch not chosen) stays a quiet line under its field until Schedule is refused for it:
 * a new draft is not a page of errors.
 */
export type DetailsField = 'title' | 'visibility' | 'kids' | 'disclose' | 'group';

export type DetailsProblem = { network: 'youtube'; problem: YoutubeDetailsProblem } | { network: 'tiktok'; problem: TikTokDetailsProblem };

const FIELD: { youtube: Record<YoutubeDetailsProblem, DetailsField>; tiktok: Record<TikTokDetailsProblem, DetailsField> } = {
  youtube: {
    title_missing: 'title',
    title_too_long: 'title',
    title_characters: 'title',
    visibility_missing: 'visibility',
    made_for_kids_missing: 'kids',
  },
  tiktok: {
    visibility_missing: 'visibility',
    disclosure_unticked: 'disclose',
    // "Branded content visibility cannot be set to private": the answer to change is who can see it.
    branded_only_you: 'visibility',
    photo_title_too_long: 'title',
    // The tab reads the account's choices again on its own; there is no one field to change.
    other_account: 'group',
  },
};

/** The values a network refuses as given; the rest are answers not given yet. */
const REFUSED = new Set<string>(['title_too_long', 'title_characters', 'branded_only_you', 'photo_title_too_long']);

/** The field a problem is about: its sentence sits under it, and the keyboard goes there. */
export function fieldOf(details: DetailsProblem): DetailsField {
  return details.network === 'youtube' ? FIELD.youtube[details.problem] : FIELD.tiktok[details.problem];
}

/**
 * Whether the sentence is a refusal now: red, and the field marked wrong for screen readers. `asked`: Schedule was
 * refused for it, or the person pressed its "Choose", in this tab's life.
 */
export function shownAsWrong(problem: string, asked: boolean): boolean {
  return asked || REFUSED.has(problem);
}
