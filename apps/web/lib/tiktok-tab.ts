/**
 * TikTok's tab, as plain rules the tab only shows: who can see it in TikTok's words, what the chosen accounts offer
 * now (read from TikTok each time the tab opens), the choices kept true to that, and the Schedule dialog's TikTok row
 * and declaration (TikTok's Content Sharing Guidelines: no default, the creator's nickname, the declaration before
 * the press).
 */
import type { AccountChoices, NetworkDetails, SocialNetwork } from '@builtiz/contracts';
import { fieldOf, type DetailsField } from './details-fields';
import { TIKTOK_BRANDED_POLICY_URL, TIKTOK_MUSIC_USAGE_URL, TIKTOK_VISIBILITIES, tiktokConsentLine, tiktokDetailsProblem, youtubeDetailsProblem, type TikTokVisibility } from '@builtiz/connectors/rules';

type TikTokDraft = NonNullable<NetworkDetails['tiktok']>;

const WHO: Record<TikTokVisibility, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only you',
};

export const tiktokWhoLabel = (visibility: TikTokVisibility): string => WHO[visibility];

/** What every chosen TikTok account allows now. Null before any is read. */
export interface JoinedChoices {
  nicknames: string[];
  visibilities: TikTokVisibility[];
  commentsOff: boolean;
  duetOff: boolean;
  stitchOff: boolean;
  mustBePrivate: boolean;
}

/** One post on several TikTok accounts goes with one set of choices: only what all of them offer. */
export function joinChoices(accounts: readonly AccountChoices[]): JoinedChoices | null {
  if (accounts.length === 0) return null;
  const known = (one: string): one is TikTokVisibility => (TIKTOK_VISIBILITIES as readonly string[]).includes(one);
  return {
    nicknames: accounts.map((one) => one.nickname),
    visibilities: TIKTOK_VISIBILITIES.filter((one) => accounts.every((account) => account.visibilities.filter(known).includes(one))),
    commentsOff: accounts.some((one) => one.commentsOff),
    duetOff: accounts.some((one) => one.duetOff),
    stitchOff: accounts.some((one) => one.stitchOff),
    mustBePrivate: accounts.some((one) => one.mustBePrivate),
  };
}

/**
 * The choices kept true to the accounts as TikTok describes them now: who can see it, cleared when no longer offered
 * (never moved to another); an interaction the account turned off, unticked; the nicknames the tab showed, kept.
 */
export function withChoices(details: TikTokDraft, joined: JoinedChoices, accountIds: readonly string[]): TikTokDraft {
  // `seenFor`: the accounts these were read for. Schedule refuses any other TikTok account (`other_account`).
  const next: TikTokDraft = { ...details, nicknameSeen: joined.nicknames.join(', '), seenFor: [...accountIds] };
  // A different destination must not inherit consent from the earlier creator, even when
  // both accounts offer the same audience. Reordering or removing a recipient is safe.
  const added = accountIds.some(id => !details.seenFor?.includes(id));
  if (added || joined.mustBePrivate || (next.visibility && !joined.visibilities.includes(next.visibility))) delete next.visibility;
  if ((added || joined.commentsOff) && next.allowComments) next.allowComments = false;
  if ((added || joined.duetOff) && next.allowDuet) next.allowDuet = false;
  if ((added || joined.stitchOff) && next.allowStitch) next.allowStitch = false;
  return next;
}

/**
 * The field the keyboard goes to when Schedule is refused for TikTok: the problem as it will be once the tab has kept
 * the choices true to the accounts (`withChoices`, which also takes away "other account"), never one about to vanish.
 * Null when nothing is left to fix. `waiting`: a post of it is live, so the choices are not rewritten.
 */
export function fieldToFix(details: TikTokDraft, joined: JoinedChoices, accountIds: readonly string[], waiting: boolean): DetailsField | null {
  const problem = waiting ? tiktokDetailsProblem(details, []) : tiktokDetailsProblem(withChoices(details, joined, accountIds), accountIds);
  return problem ? fieldOf({ network: 'tiktok', problem }) : null;
}

/** The same choices, field by field (a field left out is the same as one not set). */
export function sameTikTok(a: TikTokDraft, b: TikTokDraft): boolean {
  const fields = new Set([...Object.keys(a), ...Object.keys(b)] as Array<keyof TikTokDraft>);
  return [...fields].every((field) => (field === 'seenFor' ? (a.seenFor ?? []).join(' ') === (b.seenFor ?? []).join(' ') : a[field] === b[field]));
}

/** True when a network's own fields still stop the post: its tab shows a dot. */
export function detailsMissing(network: SocialNetwork, details: NetworkDetails, tiktokAccounts: readonly string[] = []): boolean {
  if (network === 'tiktok') return tiktokDetailsProblem(details.tiktok, tiktokAccounts) !== null;
  if (network === 'youtube') return youtubeDetailsProblem(details.youtube) !== null;
  return false;
}

/** TikTok's row in the Schedule dialog, and the declaration said right above its button. */
export function checkLine(details: TikTokDraft): { who: string; consent: string; branded: boolean } {
  const who = details.visibility ? `${WHO[details.visibility]} can see it` : '';
  const branded = details.discloseBranded === true;
  return { who, consent: tiktokConsentLine(branded), branded };
}

/**
 * TikTok's declaration in pieces, its two policy names linked to TikTok's pages as its guidelines show them. Joined,
 * the pieces are `tiktokConsentLine` word for word.
 */
export function consentParts(branded: boolean): { text: string; href?: string }[] {
  const music = { text: 'Music Usage Confirmation', href: TIKTOK_MUSIC_USAGE_URL };
  if (!branded) return [{ text: "By posting, you agree to TikTok's " }, music, { text: '.' }];
  return [{ text: "By posting, you agree to TikTok's " }, { text: 'Branded Content Policy', href: TIKTOK_BRANDED_POLICY_URL }, { text: ' and ' }, music, { text: '.' }];
}

/** TikTok's line in the check before Schedule: only when the check shows TikTok going, whatever is ticked. */
export function checkDeclaration(goes: readonly { network: string }[], details: TikTokDraft): ReturnType<typeof checkLine> | null {
  return goes.some((account) => account.network === 'tiktok') ? checkLine(details) : null;
}

/** A copy is a new draft: TikTok's choices are made again there, never carried over as a default. */
export function withoutTikTok(details: NetworkDetails): NetworkDetails {
  const { tiktok: _left, ...rest } = details;
  return rest;
}

/**
 * Branded content and Only you can't go together on TikTok. Whichever is greyed says why, and how to undo it: before
 * TikTok's audit only Only you is offered, so Branded content is greyed from the start, never left to block the one
 * choice of who can see it.
 */
export function brandedLines(details: TikTokDraft, offered: readonly TikTokVisibility[]): { brandedOff: boolean; brandedNote: string | null; onlyYouNote: string | null } {
  const onlyYouOffered = offered.length > 0 && offered.every((one) => one === 'SELF_ONLY');
  const onlyYouNote = details.discloseBranded === true && offered.includes('SELF_ONLY') ? 'Untick Branded content to choose Only you.' : null;
  if (onlyYouOffered) return { brandedOff: true, brandedNote: "Branded content needs a wider audience than Only you.", onlyYouNote };
  if (details.visibility === 'SELF_ONLY') return { brandedOff: true, brandedNote: "TikTok doesn't allow branded content that only you can see.", onlyYouNote };
  return { brandedOff: false, brandedNote: null, onlyYouNote };
}
