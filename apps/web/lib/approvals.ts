/**
 * Approvals in the browser: the drafts AI assistants wrote, what Approve all sends, and its words
 * (docs/architecture.md, "AI assistants"). Plain code with tests; the screen only shows what this says.
 */

import { isApprovals, isCanceledMany, isScheduledMany, type ApprovalDraft, type CanceledMany, type ScheduledOne } from '@builtiz/contracts';
import { send } from './assistants';
import { EARLIEST_AHEAD_MS, refuseTime, whenWords } from './schedule-times';

export const listApprovals = () => send('GET', 'approvals', isApprovals);
export const scheduleMany = (items: ApproveItem[]) => send('POST', 'drafts/schedule-many', isScheduledMany, { items });
export const cancelMany = (ids: string[]) => send('POST', 'posts/cancel-many', isCanceledMany, { ids });

export interface ApproveItem {
  id: string;
  revision: number;
  publishAt: string;
  socialAccountIds: string[];
}

/** The time a row starts with: the one the assistant proposed, unless it has passed or is too close to keep. */
export function startingAt(draft: Pick<ApprovalDraft, 'proposedPublishAt'>, now: number): number | null {
  if (!draft.proposedPublishAt) return null;
  const at = Date.parse(draft.proposedPublishAt);
  return Number.isNaN(at) || at - now < EARLIEST_AHEAD_MS ? null : at;
}

export const NO_TIME = 'Choose a time for this post.';
export const NO_ACCOUNT = 'Choose where this posts. Press Edit to choose.';

/** Why a row cannot be approved as it is, or null when it can. */
export function rowProblem(draft: Pick<ApprovalDraft, 'socialAccountIds'>, at: number | null, now: number): string | null {
  if (draft.socialAccountIds.length === 0) return NO_ACCOUNT;
  if (at === null) return NO_TIME;
  return refuseTime(at, now);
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
  /** Rows Builtiz refused at the last press: left out until the person changes them, so a press never repeats a refusal. */
  refused: ReadonlySet<string> = new Set(),
): ApproveItem[] {
  return drafts.flatMap((draft) => {
    if (skipped.has(draft.id) || refused.has(draft.id)) return [];
    const at = times.get(draft.id) ?? null;
    if (rowProblem(draft, at, now) !== null || at === null) return [];
    return [{ id: draft.id, revision: draft.revision, publishAt: new Date(at).toISOString(), socialAccountIds: draft.socialAccountIds }];
  });
}

/**
 * The main button: "Approve all 3" when every row waiting goes, "Approve 2" when some are skipped or need the person,
 * plain "Approve all" with nothing ready (the press then says why).
 */
export function approveLabel(ready: number, rows: number): string {
  if (ready === 0) return 'Approve all';
  if (ready === rows && ready > 1) return `Approve all ${ready}`;
  return `Approve ${ready}`;
}

/** Said when the button is pressed with nothing ready. */
export function nothingReady(waiting: number, skipped: number, refused = 0): string {
  if (waiting > 0 && waiting === skipped) return 'You skipped every draft. Nothing was scheduled.';
  if (refused > 0 && waiting === skipped + refused) return 'Each draft left needs a change first. Its reason is under it. Nothing was scheduled.';
  return 'Choose a time and where each post goes first. Nothing was scheduled.';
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
  if (already.length === 1) {
    const at = already[0]!.publishAt;
    parts.push(at === null ? '1 post was already scheduled before, so nothing was changed.' : `1 post was already scheduled for ${whenWords(Date.parse(at), zone, now)}, so nothing was changed.`);
  } else if (already.length > 1) {
    parts.push(`${already.length} posts were already scheduled, so nothing was changed for them. Open Scheduled to see when.`);
  }
  if (refused > 0) parts.push(needs);
  const onHold = scheduled.filter((one) => one.posts.some((post) => post.state === 'on_hold')).length;
  if (onHold > 0) parts.push(onHold === 1 ? '1 post is on hold until you reconnect its social account.' : `${onHold} posts are on hold until you reconnect their social accounts.`);
  const leftOut = [...scheduled, ...already].flatMap((one) => one.leftOut);
  if (leftOut.length === 1) parts.push(leftOut[0]!.reason);
  else if (leftOut.length > 1) parts.push(`${leftOut.length} social accounts were left out. Open Scheduled to see which.`);
  return parts.filter(Boolean).join(' ');
}

/**
 * The posts Approve all made, for its Undo: each waiting post this press wrote, with its draft. A draft already
 * scheduled before the press gives none: its posts are not this press's to move back.
 */
export function postsMade(results: readonly ScheduledOne[]): Array<{ id: string; draftId: string }> {
  return results.flatMap((one) =>
    one.outcome === 'scheduled' ? one.posts.filter((post) => post.state === 'scheduled' || post.state === 'on_hold').map((post) => ({ id: post.id, draftId: one.id })) : [],
  );
}

/**
 * What the Undo did, counted as a person counts posts: one draft on two social accounts is one post. A post is back
 * when every one of its accounts' posts moved back; one that had started on any account stays.
 */
export function postsBack(made: ReadonlyArray<{ id: string; draftId: string }>, answer: CanceledMany): { canceled: number; kept: number } {
  const kept = new Set(answer.kept.map((one) => one.id));
  const drafts = new Map<string, boolean>();
  for (const post of made) drafts.set(post.draftId, (drafts.get(post.draftId) ?? true) && !kept.has(post.id));
  const back = [...drafts.values()].filter(Boolean).length;
  return { canceled: back, kept: drafts.size - back };
}

/** The message after Undo. */
export function undoneWords(canceled: number, kept: number): string {
  if (kept === 0) return canceled === 1 ? 'Moved 1 post back. It waits here again.' : `Moved ${canceled} posts back. They wait here again.`;
  const stays = kept === 1 ? '1 post was already posting or posted, so it was not moved.' : `${kept} posts were already posting or posted, so they were not moved.`;
  return canceled === 0 ? `Nothing was moved back. ${stays}` : `Moved ${posts(canceled)} back. ${stays}`;
}

/** Waiting rows past the ones shown. */
export function moreWords(more: number): string {
  return `${more === 1 ? '1 more waits.' : `${more} more wait.`} They appear here after you approve these.`;
}

/** What the person chose on this screen and has not approved yet: kept for the tab, so Edit and Back keep it. */
export interface KeptChoices {
  times: Array<[string, number | null]>;
  skipped: string[];
}

/** The tab's storage key for one account: it holds only draft ids and times, and is read only for that account. */
export const keptKey = (account: string) => `builtiz:approvals:${account}`;

export function readKept(storage: Pick<Storage, 'getItem'> | null, account: string | null): KeptChoices {
  const none: KeptChoices = { times: [], skipped: [] };
  if (!storage || !account) return none;
  try {
    const value: unknown = JSON.parse(storage.getItem(keptKey(account)) ?? 'null');
    if (typeof value !== 'object' || value === null) return none;
    const { times, skipped } = value as Partial<KeptChoices>;
    return {
      times: Array.isArray(times) ? times.filter((one): one is [string, number | null] => Array.isArray(one) && typeof one[0] === 'string' && (one[1] === null || typeof one[1] === 'number')) : [],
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
