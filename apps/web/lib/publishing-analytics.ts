import { listDeliveries, type PostSummary } from './posts-api';
import { toLocal } from './schedule-times';

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function deliveryTime(post: PostSummary): number {
  const iso = post.postedAt;
  if (post.state !== 'posted' || post.network === 'test' || !iso || !TIMESTAMP.test(iso)) return NaN;

  const instant = Date.parse(iso);
  if (!Number.isFinite(instant)) return NaN;

  // Date.parse can roll a day such as February 30 into the next month.
  const day = iso.slice(0, 10);
  return new Date(day).toISOString().startsWith(day) ? instant : NaN;
}

function sortedDeliveries(rows: readonly PostSummary[]): PostSummary[] {
  const deliveries = new Map<string, { row: PostSummary; instant: number }>();
  for (const row of rows) {
    if (deliveries.has(row.id)) continue;
    const instant = deliveryTime(row);
    if (Number.isFinite(instant)) deliveries.set(row.id, { row, instant });
  }
  return [...deliveries.values()].sort((a, b) => b.instant - a.instant).map(({ row }) => row);
}

export async function loadDeliveries(owner: string, active: () => boolean, from: number, to: number): Promise<PostSummary[]> {
  if (!owner || !active()) return [];
  try {
    const answer = await listDeliveries(from, to, owner);
    if (!active()) return [];
    if (answer.next !== null) throw new Error('Incomplete delivery history');
    return sortedDeliveries(answer.posts);
  } catch (error) {
    if (!active()) return [];
    throw error;
  }
}

export function deliveryDay(iso: string, zone: string): string {
  return toLocal(Date.parse(iso), zone).date;
}

export function groupDeliveries(rows: readonly PostSummary[]): PostSummary[][] {
  const groups = new Map<string, PostSummary[]>();
  for (const row of sortedDeliveries(rows)) {
    const group = groups.get(row.draftId);
    if (group) group.push(row);
    else groups.set(row.draftId, [row]);
  }
  return [...groups.values()];
}
