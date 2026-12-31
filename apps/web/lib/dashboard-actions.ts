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

export function nextDashboardAction({ waiting, drafts, approvals }: {
  waiting: readonly PostSummary[];
  drafts: readonly DraftSummary[];
  approvals: number;
}, now: number): Action | null {
  const needsReview = waiting.find((row) => needsYou(row, now));
  if (needsReview) {
    return {
      href: draftHref(needsReview.draftId, 'scheduled'),
      label: 'Review a scheduled post',
      detail: needsReview.title || needsReview.excerpt || 'Untitled post',
    };
  }
  if (approvals > 0) return {
    href: '/approvals',
    label: approvals === 1 ? 'Review an assistant draft' : 'Review assistant drafts',
    detail: approvals === 1 ? '1 draft waiting for your approval' : `${approvals} drafts waiting for your approval`,
  };
  const draft = drafts[0];
  if (draft) return {
    href: draftHref(draft.id), label: 'Continue your draft', detail: draft.title || draft.excerpt || 'Untitled draft',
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
