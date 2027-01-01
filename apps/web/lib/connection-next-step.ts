import type { PostCounts } from '@builtiz/contracts';
import type { DraftsState } from './drafts-store';

/** A connection never chooses a destination or discards a draft. Hide the prompt if the next step is unclear. */
export function connectionNextStep(
  drafts: Pick<DraftsState, 'status' | 'stale' | 'drafts' | 'total' | 'approvals'>,
  counts: PostCounts | null,
) {
  if (!counts || counts.scheduled || counts.posted || counts.failed || drafts.status !== 'ready' || drafts.stale || drafts.approvals !== 0) return null;
  if (drafts.total === 0) return { href: '/drafts/new', label: 'Write your first post' };
  if (drafts.total === 1 && drafts.drafts.length === 1) {
    return { href: '/drafts/' + drafts.drafts[0]!.id, label: 'Continue your draft' };
  }
  return null;
}
