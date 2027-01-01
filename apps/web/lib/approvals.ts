/**
 * Approvals in the browser: the drafts AI assistants wrote, what Approve all sends, and its words
 * (docs/architecture.md, "AI assistants"). Plain code with tests; the screen only shows what this says.
 */

import { APPROVE_MANY_MAX, isApprovals, isCanceledMany, isScheduledMany, type ApprovalDraft, type CanceledMany, type NetworkDetails, type ScheduledMany, type ScheduledOne, type SocialAccount, type SocialNetwork } from '@builtiz/contracts';
import { send, type Answer } from './assistants';
import { formattedOf } from './draft-saver';
import { whatFits, WRITE_FIRST } from './schedule-actions';
import { EARLIEST_AHEAD_MS, refuseTime, TIME_PASSED, TIME_TOO_SOON, TOO_FAR, whenWords } from './schedule-times';
import { problemOf, problemTag } from './network-rail';
import { RULES } from '@builtiz/connectors/rules';

export const listApprovals = () => send('GET', 'approvals?order=newest', isApprovals);
/** Only a complete receipt for this batch can tell the writer what happened or offer Undo. */
export function schedulingReceipt(value: unknown, items: readonly Pick<ApproveItem, 'id'>[]): value is ScheduledMany {
  if (!isScheduledMany(value) || !items.length || value.results.length !== items.length) return false;
  const expected = new Set(items.map(item => item.id));
  return value.results.every(one => expected.delete(one.id) && (one.outcome !== 'scheduled' ||
    (one.posts.length > 0 && one.posts.every(post => post.draftId === one.id))));
}
export const scheduleMany = (items: ApproveItem[]) => send('POST', 'drafts/schedule-many',
  (value): value is ScheduledMany => schedulingReceipt(value, items), { items });
export const cancelMany = (ids: string[]) => send('POST', 'posts/cancel-many', isCanceledMany, { ids });

export interface ApproveItem {
  id: string;
  revision: number;
  publishAt: string;
  socialAccountIds: string[];
}

/**
 * Keep one press within both scheduling and Undo limits. Each chosen account can add one post.
 * Take a prefix in review order, so all remaining unskipped drafts wait for a later press.
 * A press can supply the IDs shown in its preview, which prevents another draft taking the place
 * of one whose time has passed since that preview was drawn.
 */
export function approvalBatch(items: readonly ApproveItem[], reviewedIds?: ReadonlySet<string>): ApproveItem[] {
  const ready: ApproveItem[] = [];
  let postCount = 0;
  for (const item of items) {
    if (reviewedIds && !reviewedIds.has(item.id)) continue;
    postCount += item.socialAccountIds.length;
    if (ready.length === APPROVE_MANY_MAX || postCount > APPROVE_MANY_MAX * 5) break;
    ready.push(item);
  }
  return ready;
}

/** What is still waiting after the explicitly selected batch. */
export function laterBatchWords(left: number): string {
  if (left === 0) return '';
  if (left === 1) return '1 other ready draft stays for a later batch.';
  return `${left} other ready drafts stay for a later batch.`;
}

/** Keep the review order and the corresponding batch aligned, even when the API lists oldest first. */
export function newestDrafts(drafts: readonly ApprovalDraft[]): ApprovalDraft[] {
  const created = (draft: ApprovalDraft) => {
    const at = Date.parse(draft.createdAt);
    return Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
  };
  return [...drafts].sort((a, b) => created(b) - created(a));
}

/** A background read can restore an explicit Undo, but cannot revise the next approval batch. */
export function approvalChanges(
  reviewed: readonly ApprovalDraft[], incoming: readonly ApprovalDraft[], restored: ReadonlySet<string>,
): boolean {
  const known = new Map(reviewed.map(row => [row.id, row]));
  for (const next of incoming) {
    const before = known.get(next.id);
    if (!before) {
      if (!restored.has(next.id)) return true;
      continue;
    }
    if (next.revision !== before.revision || next.proposedPublishAt !== before.proposedPublishAt ||
      next.socialAccountIds.length !== before.socialAccountIds.length ||
      next.socialAccountIds.some((id, index) => before.socialAccountIds[index] !== id)) return true;
    known.delete(next.id);
  }
  return known.size > 0;
}

/** A count can tell us how many more drafts are waiting, but not which drafts changed. */
export function changedListWords(menuCount: number, total: number): string {
  const difference = menuCount - total;
  if (difference <= 0) return 'The list of drafts has changed.';
  return difference === 1 ? '1 more draft is waiting.' : `${difference} more drafts are waiting.`;
}

/** The time a row starts with: the one the assistant proposed, unless it has passed or is too close to keep. */
export function startingAt(draft: Pick<ApprovalDraft, 'proposedPublishAt'>, now: number): number | null {
  if (!draft.proposedPublishAt) return null;
  const at = Date.parse(draft.proposedPublishAt);
  return Number.isNaN(at) || at - now < EARLIEST_AHEAD_MS ? null : at;
}

/** Only a time the person picked overrides a fresh proposal. An inherited proposal may change or disappear. */
export function reviewTimes(drafts: readonly ApprovalDraft[], chosen: ReadonlyMap<string, number>, loadedAt: number) {
  return new Map(drafts.map(draft => [draft.id, chosen.get(draft.id) ?? startingAt(draft, loadedAt)]));
}

export const NO_TIME = 'Choose a time for this post.';
export const NO_ACCOUNT = 'Choose a social account for this post.';
const ACCOUNTS_UNAVAILABLE = "Builtiz couldn't load every social account for this draft.";

/** The list and the social accounts load separately. Only a complete, unambiguous list can be approved. */
export function approvalAccounts(draft: Pick<ApprovalDraft, 'socialAccountIds'>, accounts: readonly SocialAccount[] | null): SocialAccount[] | null {
  const chosen: SocialAccount[] = [];
  for (const id of draft.socialAccountIds) {
    const [match, duplicate] = accounts?.filter((account) => account.id === id) ?? [];
    if (!match || duplicate || match.state === 'disconnected') return null;
    chosen.push(match);
  }
  return chosen;
}

/** Why a row cannot be approved as it is, or null when it can. */
export function rowProblem(draft: Pick<ApprovalDraft, 'socialAccountIds'>, at: number | null, now: number): string | null {
  if (draft.socialAccountIds.length === 0) return NO_ACCOUNT;
  if (at === null) return NO_TIME;
  return refuseTime(at, now);
}

/**
 * Said on every row that posts to TikTok, in the words Builtiz refuses the press with (`apps/api/src/posts.ts`):
 * TikTok's choices and its declaration are shown only on the post itself, so Approvals never schedules one.
 */
export const TIKTOK_FROM_THE_POST = "Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown.";

/** A draft as the composer's check reads it. */
function fitOf(draft: ApprovalDraft) {
  return {
    text: draft.text,
    versions: draft.versions,
    media: draft.media ?? [],
    mediaChoices: draft.mediaChoices ?? {},
    // Always an object: without one the composer's check does not ask a network's own choices.
    networkDetails: draft.networkDetails ?? {},
    formattedWords: formattedOf({ formatted: draft.formatted ?? false, formattedVersions: draft.formattedVersions ?? [], versions: draft.versions }),
  };
}

/**
 * What each chosen network still needs before this draft can post, one sentence each, or none when it can go. The
 * check is the composer's own (`whatFits` in lib/schedule-actions.ts, the rules the API reads), never a second set of
 * rules: Instagram's image or video, YouTube's video, title and made-for-kids answer, TikTok's files and choices, a
 * network over its length. A draft is scheduled whole or not at all, so one sentence here leaves the row out of
 * Approve all. Even on an older API without media details, every destination must be known before approval.
 */
export function rowNeeds(draft: ApprovalDraft, accounts: readonly SocialAccount[] | null): string[] {
  const chosen = approvalAccounts(draft, accounts);
  if (chosen === null) return [ACCOUNTS_UNAVAILABLE];
  if (draft.media === undefined) return [];
  const needs = whatFits(chosen, fitOf(draft)).left.map((left) => left.reason);
  if (chosen.some((account) => account.network === 'tiktok')) needs.push(TIKTOK_FROM_THE_POST);
  return [...new Set(needs)];
}

/**
 * One short mark on a row: a network's chip in the rail's own words ("No video or images", "20 over") with its whole
 * sentence beside it for "Show all" and screen readers, or the row's own (`network` null: no time, no social account).
 */
export interface RowChip {
  network: SocialNetwork | null;
  tag: string;
  sentence: string;
}

/** Said on a TikTok chip: Builtiz schedules a TikTok post only from the post itself. */
export const TIKTOK_TAG = 'Schedule in the post';
/** Said on a chip when a network's own choices are still to make (YouTube's title, its made-for-kids answer). */
export const CHOICES_TAG = 'Choices to make';

const PROBLEM_TAGS: Record<string, string> = {
  [NO_TIME]: 'No posting time',
  [NO_ACCOUNT]: 'No social account',
  [TIME_PASSED]: 'Time has passed',
  [TIME_TOO_SOON]: 'Too soon',
  [TOO_FAR]: 'Too far ahead',
};

/**
 * A row's chips: one per chosen network that still needs something (the same check as `rowNeeds`, tagged as the
 * composer's rail tags it), TikTok's always, then the row's own problem when it has a short name. Builtiz's refusal at
 * the last press has none: its sentence stands under the row. A row that cannot be read is not judged here.
 */
export function rowChips(draft: ApprovalDraft, accounts: readonly SocialAccount[] | null, problem: string | null): RowChip[] {
  const chips: RowChip[] = [];
  const chosen = approvalAccounts(draft, accounts);
  if (chosen !== null && draft.media !== undefined) {
    const fit = fitOf(draft);
    const networks = [...new Set(chosen.map((account) => account.network))];
    for (const network of networks) {
      if (network === 'tiktok') {
        chips.push({ network, tag: TIKTOK_TAG, sentence: TIKTOK_FROM_THE_POST });
        continue;
      }
      const pressed = chosen.filter((account) => account.network === network).map((account) => ({ account, pressed: true, locked: false, postState: null }));
      const found = problemOf(network, pressed, fit, []);
      // The rail's one word "Choose" sits under its network's mark; alone on a chip it says too little.
      if (found?.leftOut) chips.push({ network, tag: found.kind === 'details' ? CHOICES_TAG : problemTag(found), sentence: found.sentence });
      else {
        // Words missing on every network: the rail leaves that to the editor, so it is said here.
        const empty = whatFits(pressed.map((one) => one.account), fit).left.find((left) => left.reason === WRITE_FIRST);
        if (empty) chips.push({ network, tag: 'No words', sentence: WRITE_FIRST });
      }
    }
  }
  const tag = problem ? PROBLEM_TAGS[problem] : undefined;
  if (problem && tag) chips.push({ network: null, tag, sentence: problem });
  return chips;
}

/**
 * Retry reads missing accounts again. A network's need, or no social account, is fixed
 * in the post (Edit); no time is a time to choose; a time that cannot be used, another time. Null: the row can go,
 * and its button is Approve.
 */
export function rowFix(chips: readonly RowChip[], problem: string | null): 'retry' | 'edit' | 'choose_time' | 'change_time' | null {
  if (problem === ACCOUNTS_UNAVAILABLE) return 'retry';
  if (chips.some((chip) => chip.network !== null) || problem === NO_ACCOUNT) return 'edit';
  if (problem === NO_TIME) return 'choose_time';
  if (problem === TIME_PASSED || problem === TIME_TOO_SOON || problem === TOO_FAR) return 'change_time';
  return problem ? 'edit' : null;
}

/** What "Show all" holds beyond two lines of words: the networks that post their own words. */
export function ownWordsHint(draft: ApprovalDraft, accounts: readonly SocialAccount[] | null): string | null {
  const posts = accounts === null ? null : new Set(draft.socialAccountIds.flatMap((id) => accounts.filter((account) => account.id === id).map((account) => account.network)));
  const own = (Object.keys(draft.versions) as SocialNetwork[]).filter((network) => posts === null || posts.has(network));
  if (own.length === 0) return null;
  return own.length === 1 ? `${RULES[own[0]!].name} has its own words` : `Own words for ${own.length} networks`;
}

/** Delete pressed while a press is scheduling: nothing is deleted until that ends. */
export const DELETE_WAITS = 'Builtiz is scheduling your drafts. Delete it once that ends.';

export const READY_HEADING = 'Ready';
export const NEEDS_HEADING = 'Needs a change';

/** The empty screen: connecting an AI assistant is offered only when none is connected (null: that could not be read; undefined: not read yet). */
export function emptyWords(assistants: readonly string[] | null | undefined): { title: string; line: string | null; action: { label: string; href: string } | null } {
  const title = 'No drafts to review';
  // Not read yet: the title alone, so a person with an assistant connected is never first told to connect one.
  if (assistants === undefined) return { title, line: null, action: null };
  if (assistants === null) {
    return { title, line: "We couldn't check which AI assistants are connected.", action: { label: 'Check connections', href: '/settings#ai-assistants' } };
  }
  if (assistants.length === 0) {
    return { title, line: 'Drafts from your assistant appear here for review. You can write your own posts in Write.', action: { label: 'Connect an AI assistant', href: '/settings#ai-assistants' } };
  }
  const who = assistants.length === 1 ? assistants[0]! : 'one of your AI assistants';
  return { title, line: `Ask ${who} to draft a post, then review it here.`, action: { label: 'New post', href: '/drafts/new' } };
}

/** What to do about a row's needs: Edit opens the post, where each is fixed, and where a TikTok post is scheduled. */
export function needsNext(needs: readonly string[]): string {
  return needs.includes(TIKTOK_FROM_THE_POST) ? 'Press Edit, then schedule it from there.' : 'Press Edit to change it.';
}

/**
 * A network's own choices as the row shows them. YouTube's: only when a YouTube account is chosen on the draft (an
 * assistant may save them with none chosen; a box for a network the draft does not post to reads as a promise).
 * Null: no box. With the accounts not loaded nothing can be told, so what the draft holds is shown.
 */
export function shownChoices(draft: ApprovalDraft, accounts: readonly SocialAccount[] | null): { youtube: NonNullable<NetworkDetails['youtube']> | null } {
  const held = draft.networkDetails?.youtube ?? draft.youtube ?? null;
  if (accounts === null) return { youtube: held && Object.keys(held).length > 0 ? held : null };
  const posts = draft.socialAccountIds.some((id) => accounts.some((account) => account.id === id && account.network === 'youtube'));
  return { youtube: posts ? (held ?? {}) : null };
}

const NAME_CHARACTERS = 40;

/** A draft's name in a sentence and on a button: its title, else the start of its words. */
export function draftName(draft: Pick<ApprovalDraft, 'title' | 'excerpt'>): string {
  const letters = Array.from(draft.title.trim() || draft.excerpt.trim());
  if (letters.length === 0) return 'Untitled draft';
  return letters.length > NAME_CHARACTERS ? `${letters.slice(0, NAME_CHARACTERS).join('').trimEnd()}…` : letters.join('');
}

/** The rows Approve all left out because a network still needs something, by name, as the composer's left-out list names accounts. */
export function leftOutWords(left: ReadonlyArray<Pick<ApprovalDraft, 'title' | 'excerpt'>>): string {
  if (left.length === 0) return '';
  if (left.length > 3) return `${left.length} drafts were left out. What each needs is under it.`;
  const names = left.map((draft) => `"${draftName(draft)}"`);
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
  return `Left out: ${list}. What ${left.length === 1 ? 'it' : 'each'} needs is under it.`;
}

/**
 * What Approve all sends: each row the person did not skip and that can go as it is, in the order shown. The rest
 * stay on the screen with their reason.
 */
export function approveItems(
  drafts: readonly ApprovalDraft[],
  times: ReadonlyMap<string, number | null>,
  skipped: ReadonlySet<string>,
  now: number,
  /** Rows Builtiz refused at the last press, and rows a network still needs something for (`rowNeeds`): left out until the person changes them, so a press never repeats a refusal. */
  refused: ReadonlySet<string> = new Set(),
): ApproveItem[] {
  return drafts.flatMap((draft) => {
    if (skipped.has(draft.id)) return [];
    const at = times.get(draft.id) ?? null;
    if (!canGo(draft, at, now, refused) || at === null) return [];
    return [{ id: draft.id, revision: draft.revision, publishAt: new Date(at).toISOString(), socialAccountIds: draft.socialAccountIds }];
  });
}

/**
 * The one rule of whether a row can go as it is: a social account, a time Builtiz takes, and nothing keeping it out
 * (`out`: refused at the last press, or a network still needs something). Ready on the screen and what a press sends
 * both come from here, so the card never shows a row the press leaves behind, or the reverse.
 */
export function canGo(draft: Pick<ApprovalDraft, 'id' | 'socialAccountIds'>, at: number | null, now: number, out: ReadonlySet<string>): boolean {
  return !out.has(draft.id) && at !== null && rowProblem(draft, at, now) === null;
}

/**
 * A row as the screen draws it: its problem, its marks, the press that fixes it and whether it waits under Ready.
 * Ready is `canGo`; a row that cannot go always has a fix (Edit when only a network's need keeps it out).
 */
export function rowState(
  draft: ApprovalDraft,
  { at, now, problems, out, accounts }: { at: number | null; now: number; problems: ReadonlyMap<string, string>; out: ReadonlySet<string>; accounts: readonly SocialAccount[] | null },
): { problem: string | null; chips: RowChip[]; fix: NonNullable<ReturnType<typeof rowFix>> | null; ready: boolean } {
  const missing = approvalAccounts(draft, accounts) === null;
  const problem = missing ? ACCOUNTS_UNAVAILABLE : problems.get(draft.id) ?? rowProblem(draft, at, now);
  const chips = rowChips(draft, accounts, problem);
  const ready = !missing && canGo(draft, at, now, out);
  return { problem, chips, fix: ready ? null : (rowFix(chips, problem) ?? 'edit'), ready };
}

/**
 * The main button names scheduling, and how many drafts will go. With nothing ready it stays pressable and explains why.
 */
export function approveLabel(ready: number, rows: number): string {
  if (ready === 0) return 'Approve & schedule';
  if (ready === 2 && rows === 2) return 'Approve & schedule both';
  if (ready === rows && ready > 1) return `Approve & schedule all ${ready}`;
  return `Approve & schedule ${ready}`;
}

/** Said when the button is pressed with nothing ready. */
export function nothingReady(card: { ready: number; skipped: number; needing: number; out: number }): string {
  // Counted over the Ready card: rows under Needs a change are not the person's skips.
  if (card.ready > 0 && card.skipped === card.ready) return 'You skipped every draft. Nothing was scheduled.';
  if (card.out > 0 && card.out === card.needing) return 'Each draft left needs a change first. Its reason is under it. Nothing was scheduled.';
  return 'Choose a time and where each post goes first. Nothing was scheduled.';
}

/** The rows no press sends as they are: refused at the last press, or a network still needs something. */
export function rowsOut(problems: ReadonlyMap<string, string>, needs: ReadonlyMap<string, readonly string[]>): Set<string> {
  return new Set([...problems.keys(), ...[...needs].filter(([, list]) => list.length > 0).map(([id]) => id)]);
}

/**
 * What one press sends and what it leaves out by name. Approve all sends every row that is not skipped and can go;
 * a row's own Approve (`only`) sends that row even when skipped, since the press names it, but never one that was
 * refused or that a network still needs something for. `left` are the rows Approve all leaves out for what a network
 * still needs (a skipped row is the person's own choice and is not named).
 */
export function pressPlan(
  drafts: readonly ApprovalDraft[],
  times: ReadonlyMap<string, number | null>,
  skipped: ReadonlySet<string>,
  now: number,
  problems: ReadonlyMap<string, string>,
  needs: ReadonlyMap<string, readonly string[]>,
  only?: ApprovalDraft,
): { ready: ApproveItem[]; left: ApprovalDraft[] } {
  const out = rowsOut(problems, needs);
  if (only) return { ready: approveItems([only], times, new Set(), now, out), left: [] };
  return { ready: approveItems(drafts, times, skipped, now, out), left: drafts.filter((draft) => !skipped.has(draft.id) && (needs.get(draft.id)?.length ?? 0) > 0) };
}

/**
 * Whether the list on screen is behind: the menu's count (read again when the person comes back) differs from what
 * this screen counted. The screen then says so and offers the newest list; it never swaps rows by itself, so
 * Approve all sends only rows, and revisions, the person has had in front of them.
 */
export function listBehind(menuCount: number | null, counted: number | null): boolean {
  return menuCount !== null && counted !== null && menuCount !== counted;
}

/** Said when Approve on one row is pressed and it cannot go: its own reason where one sentence says it, else where to read it. */
export function oneNotReady(problem: string | null): string {
  return `${problem ?? 'This draft needs a change first. Its reason is under it.'} Nothing was scheduled.`;
}

/** A video's length as a phone shows it (0:07, 1:30), as the composer's own tile says it. */
export function videoLength(durationMs: number): string {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The name of a row's files for a screen reader: "2 images", "1 video", "1 video and 2 images". */
export function filesLabel(media: ReadonlyArray<{ kind?: 'image' | 'video' }>): string {
  const videos = media.filter((one) => one.kind === 'video').length;
  const images = media.length - videos;
  const parts = [...(videos > 0 ? [videos === 1 ? '1 video' : `${videos} videos`] : []), ...(images > 0 ? [images === 1 ? '1 image' : `${images} images`] : [])];
  return parts.join(' and ');
}

/** One file's name for a screen reader: its description, else "Video 1, no description". */
export function fileName(one: { kind?: 'image' | 'video'; description: string }, place: number): string {
  return one.description.trim() || `${one.kind === 'video' ? 'Video' : 'Image'} ${place}, no description`;
}

const posts = (n: number) => (n === 1 ? '1 post' : `${n} posts`);

/**
 * The message after Approve all: how many were scheduled, how many were already scheduled before this press (by
 * another tab or an assistant after the person's yes), how many need the person, and what did not go as pressed: a
 * post that waits on hold for a reconnect, or a social account a network left out (X's daily cap). A left-out
 * account alone says the network's own sentence. Times are said in `zone`.
 */
export function resultWords(results: readonly ScheduledOne[], zone: string, now: number): string {
  const scheduled = results.flatMap((one) => (one.outcome === 'scheduled' ? [one] : []));
  const already = results.flatMap((one) => (one.outcome === 'already' ? [one] : []));
  const done = scheduled.length;
  const refused = results.length - done - already.length;
  const needs = refused === 1 ? '1 post needs you.' : `${refused} posts need you.`;
  const parts = [done > 0 ? `Scheduled ${posts(done)}.` : already.length === 0 ? 'Nothing was scheduled.' : ''];
  if (already.length === 1) parts.push(alreadyWords(already[0]!, zone, now));
  else if (already.length > 1) parts.push(`${already.length} posts were already scheduled or posted, so nothing was changed for them. Open Scheduled to see them.`);
  if (refused > 0) parts.push(needs);
  const onHold = scheduled.filter((one) => one.posts.some((post) => post.state === 'on_hold')).length;
  if (onHold > 0) parts.push(onHold === 1 ? '1 post is on hold until you reconnect its social account.' : `${onHold} posts are on hold until you reconnect their social accounts.`);
  const leftOut = [...scheduled, ...already].flatMap((one) => one.leftOut);
  if (leftOut.length === 1) parts.push(leftOut[0]!.reason);
  else if (leftOut.length > 1) parts.push(`${leftOut.length} social accounts were left out. Open Scheduled to see which.`);
  return parts.filter(Boolean).join(' ');
}

/** One draft scheduled before the press, said as its post stands: an on-hold post's time may have passed, so none is said. */
function alreadyWords(one: Extract<ScheduledOne, { outcome: 'already' }>, zone: string, now: number): string {
  switch (one.state) {
    case 'scheduled':
      return one.publishAt === null ? '1 post was already scheduled, so nothing was changed.' : `1 post was already scheduled for ${whenWords(Date.parse(one.publishAt), zone, now)}, so nothing was changed.`;
    case 'on_hold':
      return '1 post was already scheduled and is on hold until you reconnect its social account, so nothing was changed.';
    case 'posting':
    case 'checking':
      return '1 post was already posting, so nothing was changed.';
    default:
      return '1 post was already posted, so nothing was changed.';
  }
}

/**
 * The posts Approve all made, for its Undo: each waiting post this press wrote, with its draft. A draft already
 * scheduled before the press gives none: its posts are not this press's to move back.
 */
export function postsMade(results: readonly ScheduledOne[]): MadePost[] {
  return results.flatMap((one) =>
    one.outcome === 'scheduled'
      ? one.posts.filter((post) => post.state === 'scheduled' || post.state === 'on_hold').map((post) => ({ id: post.id, draftId: one.id, keepsOthers: one.keepsOthers === true }))
      : [],
  );
}

/** A post Approve all made, with its draft, and whether the draft keeps live posts this press did not make. */
export interface MadePost {
  id: string;
  draftId: string;
  keepsOthers: boolean;
}

/**
 * Count the Undo by draft. Every requested copy needs a confirmed cancellation before the draft can be counted
 * as moved back. A missing or conflicting entry leaves the draft unconfirmed.
 */
export function postsBack(made: readonly MadePost[], answer: CanceledMany): { canceled: number; kept: number; stillScheduled: number; unconfirmed: number } {
  const canceled = new Set(answer.canceled);
  const kept = new Set(answer.kept.map((one) => one.id));
  const drafts = new Map<string, { back: boolean; unconfirmed: boolean; keepsOthers: boolean }>();
  for (const post of made) {
    const before = drafts.get(post.draftId) ?? { back: true, unconfirmed: false, keepsOthers: false };
    const moved = canceled.has(post.id);
    const stayed = kept.has(post.id);
    drafts.set(post.draftId, {
      back: before.back && moved && !stayed,
      unconfirmed: before.unconfirmed || moved === stayed,
      keepsOthers: before.keepsOthers || post.keepsOthers,
    });
  }
  const all = [...drafts.values()];
  return {
    canceled: all.filter((one) => one.back && !one.keepsOthers).length,
    kept: all.filter((one) => !one.back && !one.unconfirmed).length,
    stillScheduled: all.filter((one) => one.back && one.keepsOthers).length,
    unconfirmed: all.filter((one) => one.unconfirmed).length,
  };
}

/** The message after Undo. */
export function undoneWords(canceled: number, kept: number, stillScheduled = 0, unconfirmed = 0): string {
  const parts: string[] = [];
  if (canceled > 0) {
    if (kept > 0 || unconfirmed > 0) parts.push(`Moved ${posts(canceled)} back.`);
    else parts.push(canceled === 1 ? 'Moved 1 post back. It waits here again.' : `Moved ${canceled} posts back. They wait here again.`);
  }
  if (stillScheduled > 0) {
    parts.push(
      stillScheduled === 1
        ? 'Moved 1 post back from the social accounts you approved. Check its other accounts separately.'
        : `Moved ${stillScheduled} posts back from the social accounts you approved. Check their other accounts separately.`,
    );
  }
  // Kept copies may be posting, awaiting a network check, or missing. Their reasons don't share one status.
  if (kept > 0) {
    parts.push(kept === 1 ? '1 post was not fully moved back. Check its status before trying again.' : `${kept} posts were not fully moved back. Check their status before trying again.`);
  }
  if (unconfirmed > 0) parts.push(`Builtiz couldn't confirm the undo for ${posts(unconfirmed)}. Check Scheduled before trying again.`);
  return parts.join(' ');
}

/** The notice after Undo. Any reply that can still be shown is followed by a fresh read of the lists. */
export function approvalUndoNotice(made: readonly MadePost[], answer: Answer<CanceledMany>): { message: string; tone: 'worked' | 'failed' } | null {
  if (answer.kind === 'signed_out') return null;
  if (answer.kind === 'refused') return { message: answer.message, tone: 'failed' };
  if (answer.kind === 'unreachable') return { message: "Builtiz couldn't confirm the undo. Check Scheduled before trying again.", tone: 'failed' };
  const { canceled, kept, stillScheduled, unconfirmed } = postsBack(made, answer.value);
  return {
    message: undoneWords(canceled, kept, stillScheduled, unconfirmed),
    tone: kept > 0 || unconfirmed > 0 ? 'failed' : 'worked',
  };
}

/** Waiting rows past the ones shown. */
export function moreWords(more: number): string {
  return more === 1 ? '1 older draft is waiting. It will appear as you finish reviewing these drafts.'
    : `${more} older drafts are waiting. They will appear as you finish reviewing these drafts.`;
}

/** What the person chose on this screen and has not approved yet: kept for the tab, so Edit and Back keep it. */
export interface KeptChoices {
  /** Older tabs saved inherited proposals in "times". Those cannot be treated as manual choices. */
  chosenTimes: Array<[string, number]>;
  skipped: string[];
}

/** The tab's storage key for one account: it holds only draft ids and times, and is read only for that account. */
export const keptKey = (account: string) => `builtiz:approvals:${account}`;

export function readKept(storage: Pick<Storage, 'getItem'> | null, account: string | null): KeptChoices {
  const none: KeptChoices = { chosenTimes: [], skipped: [] };
  if (!storage || !account) return none;
  try {
    const value: unknown = JSON.parse(storage.getItem(keptKey(account)) ?? 'null');
    if (typeof value !== 'object' || value === null) return none;
    const { chosenTimes, skipped } = value as Partial<KeptChoices>;
    return {
      chosenTimes: Array.isArray(chosenTimes) ? chosenTimes.filter((one): one is [string, number] => Array.isArray(one) && typeof one[0] === 'string' && Number.isFinite(one[1])) : [],
      skipped: Array.isArray(skipped) ? skipped.filter((id): id is string => typeof id === 'string') : [],
    };
  } catch {
    return none;
  }
}

export function writeKept(storage: Pick<Storage, 'setItem'> | null, account: string | null, kept: KeptChoices): void {
  if (!storage || !account) return;
  try {
    storage.setItem(keptKey(account), JSON.stringify(kept));
  } catch {
    // A browser that keeps nothing still works; the choices last until the page is left.
  }
}
