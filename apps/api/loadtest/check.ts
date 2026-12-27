/**
 * Settles the load test's one question: did every post go out once, or end
 * marked failed, and never twice? It joins the posts table with the fake
 * network's ledger, which survives worker crashes.
 */
import type { LedgerRecord } from './fake-network-server.ts';

export interface PostRow {
  id: string;
  accountId: string;
  status: string;
  publishAt: Date;
  postedAt: Date | null;
}

interface DeliveryEvidence {
  requested: number;
  committed: ReadonlyMap<string, string>;
  scheduleFailed: number;
  settled: boolean;
  allowFailures: boolean;
  network: { creates: number; inFlight: number; accountOverlaps: number };
}

export interface CheckResult {
  requested: number;
  committed: number;
  scheduleFailed: number;
  settled: boolean;
  allowFailures: boolean;
  invalidRows: number;
  invalidReceipts: number;
  ledgerComplete: boolean;
  /** Receipts stored after a later-due post on the same test account. Equal times are not reversals. */
  outOfOrder: number;
  accountOverlaps: number;
  posts: number;
  byStatus: Record<string, number>;
  /** Posts the network received more than once. Must be 0. */
  sentTwice: number;
  /** Marked posted, and the network has exactly one. */
  postedOnce: number;
  /** Marked failed, and the network has none. An honest failure. */
  failedNotSent: number;
  /** Marked failed, but the network has it: the user would see "failed" for a live post. */
  failedButSent: number;
  /** Marked posted, but the network has nothing. */
  postedButMissing: number;
  /** Still claimed (publishing) at the end: nothing will settle them without a sweeper. */
  stuckPublishing: number;
  stuckPublishingButSent: number;
  /** Still scheduled although due before the end of the run. */
  missed: number;
  unconfirmed: number;
  /** Seconds from the post's time to when the network received it, for posts sent once. */
  lateness: Summary;
}

export interface Summary {
  count: number;
  min: number;
  p50: number;
  p90: number;
  p99: number;
  max: number;
}

export function summarize(values: number[]): Summary {
  if (values.length === 0) return { count: 0, min: 0, p50: 0, p90: 0, p99: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    count: sorted.length,
    min: round(sorted[0]!),
    p50: round(at(50)),
    p90: round(at(90)),
    p99: round(at(99)),
    max: round(sorted[sorted.length - 1]!),
  };
}

export function check(posts: PostRow[], ledger: LedgerRecord[], now: Date, evidence: DeliveryEvidence, graceMs = 60_000): CheckResult {
  const byPost = new Map<string, LedgerRecord[]>();
  const { requested, committed, scheduleFailed, settled, allowFailures, network } = evidence;
  let invalidReceipts = 0;
  let outOfOrder = 0;
  let expectedSequence = 1;
  const due = new Map(posts.map((p) => [p.id, p.publishAt.getTime()]));
  const latest = new Map<string, number>();
  for (const r of ledger) {
    if (r.seq !== expectedSequence++) invalidReceipts++;
    const time = due.get(r.postId);
    if (time !== undefined && r.accountId !== null) {
      const last = latest.get(r.accountId);
      if (last !== undefined && time < last) outOfOrder++;
      else latest.set(r.accountId, time);
    }
    if (!committed.has(r.postId) || committed.get(r.postId) !== r.accountId) invalidReceipts++;
    const list = byPost.get(r.postId) ?? [];
    list.push(r);
    byPost.set(r.postId, list);
  }
  const result: CheckResult = {
    requested,
    committed: committed.size,
    scheduleFailed,
    settled,
    allowFailures,
    invalidRows: 0,
    invalidReceipts,
    outOfOrder,
    accountOverlaps: network.accountOverlaps,
    ledgerComplete: network.inFlight === 0 && network.creates === ledger.length,
    posts: posts.length,
    byStatus: {},
    sentTwice: 0,
    postedOnce: 0,
    failedNotSent: 0,
    failedButSent: 0,
    postedButMissing: 0,
    stuckPublishing: 0,
    stuckPublishingButSent: 0,
    missed: 0,
    unconfirmed: 0,
    lateness: summarize([]),
  };
  const lateness: number[] = [];
  const seen = new Set<string>();
  for (const post of posts) {
    if (seen.has(post.id) || !committed.has(post.id) || committed.get(post.id) !== post.accountId) result.invalidRows++;
    seen.add(post.id);
    result.byStatus[post.status] = (result.byStatus[post.status] ?? 0) + 1;
    const records = byPost.get(post.id) ?? [];
    if (records.length > 1) result.sentTwice += 1;
    if (records.length === 1) {
      lateness.push((Date.parse(records[0]!.receivedAt) - post.publishAt.getTime()) / 1000);
    }
    switch (post.status) {
      case 'posted':
        if (records.length === 1) result.postedOnce += 1;
        if (records.length === 0) result.postedButMissing += 1;
        break;
      case 'failed':
        if (records.length === 0) result.failedNotSent += 1;
        else result.failedButSent += 1;
        break;
      case 'publishing':
        result.stuckPublishing += 1;
        if (records.length > 0) result.stuckPublishingButSent += 1;
        break;
      case 'unconfirmed':
        result.unconfirmed += 1;
        break;
      case 'scheduled':
        if (post.publishAt.getTime() < now.getTime() - graceMs) result.missed += 1;
        break;
    }
  }
  result.lateness = summarize(lateness);
  return result;
}

/** Flag every reversal for review, even if a provider backoff might explain it. */
export function orderHolds(r: CheckResult): boolean {
  return r.accountOverlaps === 0 && r.outOfOrder === 0;
}

/** Verify the complete workload. Only fault runs may finish with unsent failures. */
export function exactlyOnceHolds(r: CheckResult): boolean {
  return (
    r.requested > 0 &&
    r.requested === r.committed &&
    r.committed === r.posts &&
    r.scheduleFailed === 0 &&
    r.settled &&
    r.ledgerComplete &&
    r.invalidRows === 0 &&
    r.invalidReceipts === 0 &&
    (r.allowFailures || r.failedNotSent === 0) &&
    r.sentTwice === 0 &&
    r.postedButMissing === 0 &&
    r.failedButSent === 0 &&
    r.stuckPublishing === 0 &&
    r.missed === 0 &&
    r.unconfirmed === 0 &&
    r.postedOnce + r.failedNotSent === r.posts
  );
}
