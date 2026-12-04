/**
 * Approvals in the browser: the drafts AI assistants wrote, what Approve all sends, and its words
 * (docs/architecture.md, "AI assistants"). Plain code with tests; the screen only shows what this says.
 */

import { isApprovals, isCanceledMany, isScheduledMany, type ApprovalDraft, type CanceledMany, type ScheduledOne } from '@builtiz/contracts';
import { send } from './assistants';
import { EARLIEST_AHEAD_MS, refuseTime } from './schedule-times';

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
export const NO_ACCOUNT = 'Choose where this posts. Open it to choose.';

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
export function approveItems(drafts: readonly ApprovalDraft[], times: ReadonlyMap<string, number | null>, skipped: ReadonlySet<string>, now: number): ApproveItem[] {
  return drafts.flatMap((draft) => {
    if (skipped.has(draft.id)) return [];
    const at = times.get(draft.id) ?? null;
    if (rowProblem(draft, at, now) !== null || at === null) return [];
    return [{ id: draft.id, revision: draft.revision, publishAt: new Date(at).toISOString(), socialAccountIds: draft.socialAccountIds }];
  });
}

/** The main button: "Approve all 3", "Approve 1"; with nothing ready, still named, and the press says why. */
export function approveLabel(ready: number): string {
  return ready === 1 ? 'Approve 1' : `Approve all ${ready}`;
}

/** Said when the button is pressed with nothing ready. */
export function nothingReady(waiting: number, skipped: number): string {
  if (waiting > 0 && waiting === skipped) return 'You skipped every draft. Nothing was scheduled.';
  return 'Choose a time and where each post goes first. Nothing was scheduled.';
}

const posts = (n: number) => (n === 1 ? '1 post' : `${n} posts`);

/** The message after Approve all: how many were scheduled, and how many need the person. */
export function resultWords(results: readonly ScheduledOne[]): string {
  const done = results.filter((one) => one.outcome === 'scheduled').length;
  const refused = results.length - done;
  if (done === 0) return refused === 1 ? 'Nothing was scheduled. 1 post needs you.' : `Nothing was scheduled. ${refused} posts need you.`;
  const first = `Scheduled ${posts(done)}.`;
  if (refused === 0) return first;
  return `${first} ${refused === 1 ? '1 post needs you.' : `${refused} posts need you.`}`;
}

/** The posts Approve all made, for its Undo: every waiting post of each draft it scheduled, with its draft. */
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
  return `Moved ${posts(canceled)} back. ${kept === 1 ? 'Builtiz is already posting 1 post, so it stays.' : `Builtiz is already posting ${kept} posts, so they stay.`}`;
}
