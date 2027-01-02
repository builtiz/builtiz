const draftUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An editor visit from a particular approval row. Only these known query values may select the return path. */
export function approvalArrival(draftId: string | undefined, query: Pick<URLSearchParams, 'getAll'>): { back: string; chooseAccounts: boolean } | null {
  if (!draftId || !draftUuid.test(draftId)) return null;
  const from = query.getAll('from');
  if (from.length !== 1 || from[0] !== 'approvals') return null;
  const step = query.getAll('step');
  if (step.length > 1 || (step.length === 1 && step[0] !== 'accounts')) return null;
  return { back: `/approvals#approval-${encodeURIComponent(draftId)}`, chooseAccounts: step.length === 1 };
}

/** Go straight to the missing choice. A regular Edit opens the writing surface. */
export function approvalEditHref(id: string, chooseAccount = false): string {
  return `/drafts/${encodeURIComponent(id)}?from=approvals${chooseAccount ? '&step=accounts' : ''}`;
}

/** A query survives sign-in. Preserve existing links back from the editor as well. */
export function approvalTarget({ hash, search }: Pick<Location, 'hash' | 'search'>): string | null {
  const ids = new URLSearchParams(search).getAll('draft');
  if (!ids.length) return hash.startsWith('#approval-') ? hash.slice(1) : null;
  if (ids.length !== 1 || !ids[0] || !draftUuid.test(ids[0])) return null;
  return 'approval-' + ids[0].toLowerCase();
}
