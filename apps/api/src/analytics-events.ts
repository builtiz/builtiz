import { assistantKind, delayOf, durationOf, leadTimeOf, sendEvent, setPersonFrom, TEST_NETWORK, type AssistantTool, type ToolOutcome } from '@builtiz/analytics';
import { randomUUID } from 'node:crypto';
import type { Problem } from '@builtiz/connectors';
import { assistants, socialAccounts, type Database, type SocialNetwork } from '@builtiz/db';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';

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
 * an account that cannot post, and an image problem (too large, more than the network takes, changed or gone) need a
 * change first.
 */
export function retryable(problem: Problem): boolean {
  return !(['too_long', 'duplicate', 'account_cannot_post', 'image_too_large', 'images_not_taken', 'image_changed', 'image_refused', 'video_refused'] as Problem[]).includes(problem);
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
 * reconnecting still counts). Counted inside the gated work, after the gate found the account sharing, and sent
 * at once, so each count is read as late as it can be. Two gates run at once (`GATE_READS`), so two counts read close
 * together can still leave in either order: rare, and set right by the next change. Nothing waits on it, and with
 * analytics off nothing is read.
 */
export function refreshNetworksConnected(db: Database, accountId: string): void {
  setPersonFrom(db, accountId, async () => {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')));
    return { networks_connected: row?.count ?? 0 };
  });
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

/** What each account tool does when it is not refused. `schedule_post` counts as scheduled even when due within the hour. */
const TOOL_DONE: Record<AssistantTool, ToolOutcome> = {
  list_social_accounts: 'read',
  list_post_templates: 'read',
  get_post_template: 'read',
  list_account_groups: 'read',
  list_drafts: 'read',
  get_draft: 'read',
  create_draft: 'drafted',
  update_draft: 'changed',
  list_posts: 'read',
  get_post: 'read',
  check_schedule_availability: 'read',
  get_delivery: 'read',
  get_post_performance: 'read',
  get_publishing_summary: 'read',
  review_draft: 'read',
  list_draft_media: 'read',
  attach_draft_media: 'changed',
  undo_delivery: 'unscheduled',
  schedule_post: 'scheduled',
  post_now: 'posting_soon',
  unschedule_post: 'unscheduled',
  get_approve_link: 'read',
};

/**
 * `assistant_tool_called`: which assistant (its kind, never its name), which tool, what it did and how long it took.
 * Never the call's arguments or its answer. It counts calls: each is its own, so its id is random, and a call the
 * assistant sends again (answered from the stored record) counts again.
 */
export function reportToolCalled(db: Database, assistant: { accountId: string; name: string }, tool: AssistantTool, ended: 'done' | 'refused' | 'failed', ms: number): void {
  afterCommit(() =>
    sendEvent(
      db,
      assistant.accountId,
      'assistant_tool_called',
      { assistant: assistantKind(assistant.name), tool, outcome: ended === 'done' ? TOOL_DONE[tool] : ended, duration: durationOf(ms) },
      { seed: randomUUID(), at: new Date() },
    ),
  );
}

/** `assistant_connected` when an assistant's app collects its first key, once (its row), and the count on the person. */
export function reportAssistantConnected(db: Database, accountId: string, assistant: { id: string; name: string; canPost: boolean }): void {
  afterCommit(() => sendEvent(db, accountId, 'assistant_connected', { assistant: assistantKind(assistant.name), can_post: assistant.canPost }, { seed: assistant.id, at: new Date() }));
  refreshAssistantsConnected(db, accountId);
}

/** `assistant_disconnected` for each assistant a change disconnected, and the count on the person. */
export function reportAssistantsDisconnected(db: Database, accountId: string, gone: Array<{ id: string; name: string; disconnectedAt: Date | null }>): void {
  afterCommit(() => {
    for (const assistant of gone) {
      const at = assistant.disconnectedAt ?? new Date();
      sendEvent(db, accountId, 'assistant_disconnected', { assistant: assistantKind(assistant.name) }, { seed: `${assistant.id}:${seedTime(at)}`, at });
    }
  });
  if (gone.length > 0) refreshAssistantsConnected(db, accountId);
}

/** `assistant_drafts_approved`: one Approve all that scheduled `count` drafts. Each press is its own, so its id is random. */
export function reportDraftsApproved(db: Database, accountId: string, count: number): void {
  if (count > 0) afterCommit(() => sendEvent(db, accountId, 'assistant_drafts_approved', { count }, { seed: randomUUID(), at: new Date() }));
}

/** The person property `assistants_connected`, counted inside the gated work, as `networks_connected`. */
function refreshAssistantsConnected(db: Database, accountId: string): void {
  setPersonFrom(db, accountId, async () => {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(assistants)
      .where(and(eq(assistants.accountId, accountId), isNull(assistants.disconnectedAt), isNotNull(assistants.connectedAt)));
    return { assistants_connected: row?.count ?? 0 };
  });
}
