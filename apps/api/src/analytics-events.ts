import { analyticsOn, delayOf, leadTimeOf, sendEvent, setPerson, TEST_NETWORK } from '@builtiz/analytics';
import type { Problem } from '@builtiz/connectors';
import { accounts, socialAccounts, type Database, type SocialNetwork } from '@builtiz/db';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';

/**
 * The app's events, sent after the change they report has committed (docs/architecture.md, "Analytics"). Each
 * helper here only shapes an event from rows already read; sending never waits and never throws
 * (`@builtiz/analytics`). Nothing here reads a person's words.
 */

/** A time as part of a seed, never throwing (an invalid time gives a seed the catalogue then refuses). */
export function seedTime(at: Date): string {
  const ms = at instanceof Date ? at.getTime() : Number.NaN;
  return Number.isNaN(ms) ? 'invalid' : new Date(ms).toISOString();
}

/** Runs what reports a change that has committed. Nothing it throws reaches the change: analytics never alters it. */
export function afterCommit(report: (() => void) | undefined): void {
  try {
    report?.();
  } catch {
    // Never reaches the caller.
  }
}

/** A post's network as the catalogue counts it: Builtiz's test network (no social account) is dropped there. */
export function countedNetwork(network: string | null | undefined): SocialNetwork | typeof TEST_NETWORK {
  return (network ?? TEST_NETWORK) as SocialNetwork | typeof TEST_NETWORK;
}

/**
 * Whether the person can try a failed post again as it is. Words a network refused as too long or a duplicate,
 * and an account that cannot post, need a change first.
 */
export function retryable(problem: Problem): boolean {
  return !(['too_long', 'duplicate', 'account_cannot_post'] as Problem[]).includes(problem);
}

/** One post written by Schedule, an assistant's schedule or Approve all. */
export interface ScheduledPost {
  id: string;
  network: string | null;
  publishAt: Date;
  approvedAt: Date;
  assistantId: string | null;
  /** Written straight on hold, its account needing a reconnect: also counted as `post_on_hold`. */
  heldFor?: Problem;
}

export function reportScheduled(db: Database, accountId: string, written: ScheduledPost[], postNow: boolean): void {
  for (const post of written) {
    if (post.heldFor) {
      sendEvent(db, accountId, 'post_on_hold', { post_id: post.id, network: countedNetwork(post.network), reason: post.heldFor }, { seed: `${post.id}:${seedTime(post.approvedAt)}`, at: post.approvedAt });
    }
    sendEvent(
      db,
      accountId,
      'post_scheduled',
      {
        post_id: post.id,
        network: countedNetwork(post.network),
        made_by: post.assistantId ? 'assistant' : 'person',
        post_now: postNow,
        lead_time: leadTimeOf(post.approvedAt, post.publishAt),
      },
      { seed: `${post.id}:${seedTime(post.approvedAt)}`, at: post.approvedAt },
    );
  }
}

/** A post the network took, by the publish path (seed: its attempt) or a later check (seed: the post). */
export function reportPosted(
  db: Database,
  post: { id: string; accountId: string; network: string | null; assistantId: string | null; publishAt: Date; attempts: number },
  postedAt: Date,
  seed: string,
): void {
  sendEvent(
    db,
    post.accountId,
    'post_posted',
    {
      post_id: post.id,
      network: countedNetwork(post.network),
      made_by: post.assistantId ? 'assistant' : 'person',
      delay: delayOf(post.publishAt, postedAt),
      attempts: Math.max(post.attempts, 1),
    },
    { seed, at: postedAt },
  );
}

/**
 * The person property `networks_connected`: how many social accounts the account has connected (one that needs
 * reconnecting still counts). Read in the background after a connect or a disconnect; nothing waits on it, and
 * with analytics off nothing is read.
 */
export function refreshNetworksConnected(db: Database, accountId: string): void {
  if (!analyticsOn()) return;
  void (async () => {
    // Counted only for an account that shares (the gate reads it again before anything is sent).
    const [sharing] = await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.id, accountId), isNull(accounts.analyticsOffAt)));
    if (!sharing) return;
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')));
    setPerson(db, accountId, { networks_connected: row?.count ?? 0 });
  })().catch(() => undefined);
}

/** The person's answer for an unclear post: "It's on the network" is `post_posted`, "It's not there" `post_failed`. */
export function reportSettled(
  db: Database,
  accountId: string,
  row: { id: string; network: string | null; assistantId: string | null; publishAt: Date; attempts: number; postedAt: Date | null; at: Date },
  posted: boolean,
): void {
  const at = new Date(row.at);
  if (posted) {
    reportPosted(db, { ...row, accountId }, row.postedAt ?? at, `settle:${row.id}`);
  } else {
    sendEvent(db, accountId, 'post_failed', { post_id: row.id, network: countedNetwork(row.network), reason: 'not_on_network', retryable: true }, { seed: `settle:${row.id}`, at });
  }
}
