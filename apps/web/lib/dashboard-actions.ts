import type { DraftSummary, PostPage, PostSummary, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { needsYou } from './social-accounts';

type Action = { href: string; label: string; detail?: string };

const draftHref = (id: string, view?: 'failed' | 'scheduled') =>
  `/drafts/${encodeURIComponent(id)}${view ? `?view=${view}` : ''}`;

export function failureAction(page: PostPage | null): Action {
  // The list total counts drafts. A returned page can contain many destinations of a single draft.
  const first = page?.posts[0];
  if (page?.total !== 1 || !first || page.posts.some((row) => row.state !== 'failed' || row.draftId !== first.draftId)) {
    return { href: '/?view=failed', label: 'Review failed posts' };
  }
  const networks = new Set(page.posts.map((row) => row.network));
  const title = first.title || first.excerpt || 'Untitled post';
  const detail = page.next === null && networks.size === 1 ? `${title} · ${RULES[first.network].name}` : title;
  return {
    href: draftHref(first.draftId, 'failed'),
    label: 'Review failed post',
    detail,
  };
}

export type DashboardTask =
  | { kind: 'delivery' | 'attention'; title: string; detail: string; label: string; href: string }
  | { kind: 'review'; title: string; detail: string; label: string; href: string }
  | { kind: 'draft' | 'upcoming'; title: string; at: string; label: string; href: string };

/** One route to the most useful record. Never turn a count into a guessed draft or delivery. */
export function nextDashboardAction({ waiting, drafts, approvals, failed = 0, failedPost = null }: {
  waiting: readonly PostSummary[];
  drafts: readonly DraftSummary[];
  approvals: number;
  failed?: number;
  failedPost?: PostPage | null;
}, now: number): DashboardTask | null {
  if (failed > 0) {
    const action = failureAction(failed === 1 ? failedPost : null);
    return {
      kind: 'delivery', href: action.href, label: failed === 1 ? 'Review delivery' : 'Review deliveries',
      title: failed === 1 ? 'Check delivery for one post' : `Check delivery for ${failed} posts`,
      detail: action.detail ?? 'Check what happened on each account before trying again.',
    };
  }
  const needsReview = waiting.find((row) => needsYou(row, now));
  if (needsReview) {
    return {
      kind: 'attention', href: draftHref(needsReview.draftId, 'scheduled'), label: 'Review post',
      title: needsReview.state === 'checking' ? 'Check whether this post went out' : 'A post needs your attention',
      detail: needsReview.title || needsReview.excerpt || 'Untitled post',
    };
  }
  if (approvals > 0) return {
    kind: 'review', href: '/approvals', label: approvals === 1 ? 'Review draft' : 'Review drafts',
    title: approvals === 1 ? 'One draft is ready to review' : `${approvals} drafts are ready to review`,
    detail: 'Check the text, choose where to post and confirm the time.',
  };
  const draft = drafts[0];
  if (draft) return {
    kind: 'draft', href: draftHref(draft.id), label: 'Continue writing',
    title: draft.title || draft.excerpt || 'Untitled draft', at: draft.updatedAt,
  };
  const upcoming = waiting[0];
  if (upcoming?.state === 'scheduled' && Date.parse(upcoming.publishAt) > now && !upcoming.problem) return {
    kind: 'upcoming', href: draftHref(upcoming.draftId, 'scheduled'), label: 'View scheduled post',
    title: upcoming.title || upcoming.excerpt || 'Untitled post', at: upcoming.publishAt,
  };
  return null;
}

/** Counts only future scheduled deliveries for this account. The first page may be incomplete, so its count is a lower bound. */
export function upcomingForAccount(account: Pick<SocialAccount, 'id' | 'state' | 'signInEndsAt'>, page: PostPage | null, now: number): { label: string; href?: string } | null {
  if (!page) return null;
  const expiration = account.signInEndsAt ? Date.parse(account.signInEndsAt) : Number.POSITIVE_INFINITY;
  const rows = page.posts.filter((post) =>
    post.state === 'scheduled' && post.socialAccount?.id === account.id && Date.parse(post.publishAt) > now);
  const affected = account.state !== 'connected' ? rows : rows.filter((post) => Date.parse(post.publishAt) >= expiration);
  const count = rows.length;
  const certain = page.next === null;
  if (count === 0) return certain ? { label: 'No upcoming posts' } : null;
  const affectedCount = affected.length;
  const label = affectedCount
    ? `${certain ? affectedCount : `At least ${affectedCount}`} upcoming ${affectedCount === 1 ? 'post' : 'posts'} ${account.state === 'connected' ? 'scheduled after sign-in ends' : 'at risk of going on hold'}`
    : `${certain ? count : `At least ${count}`} upcoming ${count === 1 ? 'post' : 'posts'}`;
  const matching = affectedCount ? affected : rows;
  const href = certain && matching.every((row) => row.draftId === matching[0]?.draftId)
    ? draftHref(matching[0]!.draftId, 'scheduled') : '/?view=scheduled';
  return { label, href };
}
