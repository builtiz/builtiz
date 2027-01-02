import { RULES } from '@builtiz/connectors/rules';
import { reportDraftsApproved } from './analytics-events.js';
import type { ApprovalDraft, Approvals, AttachedMedia, CanceledMany, MediaChoices, MediaKind, NetworkDetails, Post, PostState, ScheduledOne, SocialNetwork } from '@builtiz/contracts';
import { assistants, draftTexts, drafts, posts, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, asc, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { withSmall } from './media/draft-media.js';
import { fileUrl } from './media/media.js';
import { refusalSentence, type CheckPlace } from './networks/schedule-checks.js';
import type { ReadFirst } from './read-before-new-post.js';
import { MOVE_TO_DRAFTS_UNCERTAIN, cancel, checkingPostRefusal, schedule, scheduleRefusal } from './posts.js';

/**
 * Approvals: the drafts AI assistants wrote, approved by the person on one screen, often a phone
 * (docs/architecture.md, "AI assistants"). Approve all schedules each draft through the same `schedule` as the
 * Schedule button, one draft at a time, so one that cannot go (too long for X, an account that needs reconnecting)
 * never stops the others; and its Undo moves each new post back to drafts through the same `cancel` as Move to
 * drafts. The publishing engine is not changed.
 */

const EXCERPT_CHARACTERS = 140;
/** The most drafts the screen lists at once. More wait for the next visit; `total` says how many there are. */
export const APPROVALS_SHOWN = 100;

/** How many drafts wait for approval: what `get_approve_link` says, and the most an assistant may leave waiting. */
export async function countApprovals(db: Database, accountId: string): Promise<number> {
  const [total] = await db.select({ n: count() }).from(drafts).where(waiting(accountId));
  return total?.n ?? 0;
}

/** The most drafts an account's assistants may leave waiting in Approvals: past it, create_draft is refused. */
export const WAITING_MAX = 100;

/** A draft an assistant wrote that is not deleted and has no live post. */
const waiting = (accountId: string) =>
  and(
    eq(drafts.accountId, accountId),
    isNotNull(drafts.assistantId),
    isNull(drafts.deletedAt),
    sql`not exists (select 1 from ${posts} where ${posts.draftId} = ${drafts.id} and ${posts.status} <> 'canceled')`,
  );

/** The drafts waiting for the person's approval. Older clients use the original oldest-first order. */
export async function listApprovals(db: Database, accountId: string, order: 'oldest' | 'newest' = 'oldest'): Promise<Approvals> {
  const sort = order === 'newest' ? desc : asc;
  const rows = await db
    .select({
      id: drafts.id,
      title: drafts.title,
      start: sql<string | null>`left(btrim(regexp_replace(${draftTexts.text}, '\\s+', ' ', 'g')), ${EXCERPT_CHARACTERS + 1})`,
      text: draftTexts.text,
      versions: sql<Record<string, string>>`coalesce((select jsonb_object_agg(v.network, v.text) from draft_versions v where v.draft_id = "drafts"."id"), '{}'::jsonb)`,
      // Its files in the order they post, as the draft itself answers them (`readDraftMedia`), read with the row
      // (never one more query per draft). A file that was deleted is not answered.
      media: sql<Array<{ id: string; kind: MediaKind; description: string; contentType: string | null; width: number | null; height: number | null; bytes: number | null; durationMs: number | null; smallKey: string | null }>>`coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'smallKey', f.small_key, 'description', m.description, 'contentType', f.content_type, 'width', f.width, 'height', f.height, 'bytes', f.bytes, 'durationMs', f.duration_ms) order by m.position, m.id) from draft_media m join media f on f.id = m.media_id where m.draft_id = "drafts"."id" and f.deleted_at is null), '[]'::jsonb)`,
      // Each network's choice of files, and the files ticked for a `chosen` one (`readMediaChoices`).
      choices: sql<Record<string, string>>`coalesce((select jsonb_object_agg(c.network, c.mode) from draft_media_choices c where c.draft_id = "drafts"."id"), '{}'::jsonb)`,
      ticks: sql<Array<{ network: string; mediaId: string }>>`coalesce((select jsonb_agg(jsonb_build_object('network', t.network, 'mediaId', t.media_id)) from draft_media_networks t where t.draft_id = "drafts"."id"), '[]'::jsonb)`,
      // Each network's own choices (YouTube's, TikTok's), as the draft answers them.
      details: sql<Record<string, unknown>>`coalesce((select jsonb_object_agg(d.network, d.details) from draft_network_details d where d.draft_id = "drafts"."id"), '{}'::jsonb)`,
      formatted: draftTexts.formatted,
      formattedVersions: sql<string[]>`coalesce(array(select v.network from draft_versions v where v.draft_id = "drafts"."id" and v.formatted order by v.network), '{}')`,
      revision: drafts.revision,
      proposedPublishAt: drafts.proposedPublishAt,
      writtenBy: assistants.name,
      createdAt: drafts.createdAt,
      // The chosen social accounts that can take a post (connected, or waiting for a reconnect), oldest choice first.
      socialAccountIds: sql<string[]>`coalesce(array(select c.social_account_id::text from draft_social_accounts c join social_accounts s on s.id = c.social_account_id where c.draft_id = "drafts"."id" and s.status <> 'disconnected' order by c.created_at, c.social_account_id), '{}')`,
    })
    .from(drafts)
    .innerJoin(assistants, eq(assistants.id, drafts.assistantId))
    .leftJoin(draftTexts, and(eq(draftTexts.draftId, drafts.id), eq(draftTexts.networkFamily, 'short')))
    .where(waiting(accountId))
    .orderBy(sort(drafts.createdAt), sort(drafts.id))
    .limit(APPROVALS_SHOWN);
  const [total] = await db.select({ n: count() }).from(drafts).where(waiting(accountId));
  return {
    drafts: rows.map((row): ApprovalDraft => {
      const letters = Array.from(row.start ?? '');
      const media: AttachedMedia[] = row.media.map((one) => ({ id: one.id, kind: one.kind, url: fileUrl(one.id), ...withSmall(one), description: one.description, contentType: one.contentType ?? '', width: one.width ?? 0, height: one.height ?? 0, bytes: one.bytes ?? 0, ...(one.durationMs !== null ? { durationMs: one.durationMs } : {}) }));
      const mediaChoices: MediaChoices = {};
      // As the draft answers them: a draft with no files has no choices to read.
      for (const [network, mode] of (media.length > 0 ? Object.entries(row.choices) : []) as Array<[SocialNetwork, string]>) {
        const ticked = new Set(row.ticks.filter((tick) => tick.network === network).map((tick) => tick.mediaId));
        mediaChoices[network] = mode === 'none' ? { mode: 'none' } : { mode: 'chosen', mediaIds: media.filter((one) => ticked.has(one.id)).map((one) => one.id) };
      }
      const networkDetails = row.details as NetworkDetails;
      const excerpt = letters.length > EXCERPT_CHARACTERS ? `${letters.slice(0, EXCERPT_CHARACTERS).join('').trimEnd()}…` : letters.join('');
      return {
        id: row.id,
        title: row.title,
        excerpt,
        text: row.text ?? '',
        versions: row.versions as ApprovalDraft['versions'],
        revision: row.revision,
        socialAccountIds: row.socialAccountIds,
        youtube: (networkDetails.youtube as ApprovalDraft['youtube']) ?? null,
        images: media.map((one) => ({ id: one.id, url: one.url, description: one.description })),
        media,
        mediaChoices,
        networkDetails,
        formatted: row.formatted ?? false,
        formattedVersions: row.formattedVersions as SocialNetwork[],
        proposedPublishAt: row.proposedPublishAt?.toISOString() ?? null,
        writtenBy: row.writtenBy,
        createdAt: row.createdAt.toISOString(),
      };
    }),
    total: total?.n ?? 0,
  };
}

/** One draft of Approve all: the draft at the revision the person saw, its time and its social accounts. */
export interface ApproveItem {
  id: string;
  revision: number;
  publishAt: Date;
  socialAccountIds: string[];
}

/**
 * Approve all: each draft scheduled as the Schedule button schedules it, each in its own transaction, in the order
 * sent. Each draft answers on its own: scheduled with the posts this press wrote (the only ones its Undo moves back),
 * already scheduled before this press (pressed twice, a lost answer sent again, another tab, or an assistant after
 * the person's yes: nothing is written and nothing is the Undo's), or refused with the sentence that says why.
 */
export async function scheduleMany(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  items: ApproveItem[],
  check?: CheckPlace,
  readFirst?: ReadFirst,
): Promise<ScheduledOne[]> {
  const results: ScheduledOne[] = [];
  let approved = 0;
  try {
    for (const item of items) {
      const result = await schedule(db, queue, accountId, item.id, { revision: item.revision, publishAt: item.publishAt, socialAccountIds: item.socialAccountIds, requireFailedReview: true }, check, undefined, readFirst);
      if (result.kind === 'created') {
        approved += 1;
        const mine = result.posts.filter((post) => result.written.includes(post.id));
        const keepsOthers = result.posts.some((post) => !result.written.includes(post.id) && post.state !== 'failed');
        results.push({ id: item.id, outcome: 'scheduled', posts: mine, leftOut: result.leftOut, keepsOthers });
      } else if (result.kind === 'existing') {
        results.push({ id: item.id, outcome: 'already', ...alreadyAs(result.posts, item.socialAccountIds), leftOut: result.leftOut ?? [] });
      } else {
        // Said on the Approvals screen, where the next step is on the row itself.
        const reason =
          result.kind === 'changed_elsewhere' && !result.restoreReviewRequired && !result.retryReviewRequired
            ? 'This draft changed after this page loaded. Nothing was scheduled. Press Edit to check it, then approve it again.'
            : scheduleRefusal(result, 'Nothing was scheduled.');
        results.push({ id: item.id, outcome: 'refused', reason });
      }
    }
  } finally {
    // Drafts this press scheduled, also when a later one failed; one already scheduled is not counted again.
    reportDraftsApproved(db, accountId, approved);
  }
  return results;
}

/**
 * How a draft scheduled before the press stands on the accounts pressed: waiting (scheduled, with its earliest time),
 * on hold, posting (or being checked) or posted. A waiting post is named first, as the one the person can still act on.
 */
function alreadyAs(live: readonly Post[], socialAccountIds: readonly string[]): { state: PostState; publishAt: string | null } {
  const pressed = live.filter((post) => post.socialAccount !== null && socialAccountIds.includes(post.socialAccount.id));
  const shown = pressed.length > 0 ? pressed : live;
  const earliest = (state: PostState) => {
    const times = shown.filter((post) => post.state === state).map((post) => post.publishAt);
    return times.length > 0 ? times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
  };
  for (const state of ['scheduled', 'on_hold', 'posting', 'checking', 'posted'] as const) {
    if (shown.some((post) => post.state === state)) return { state, publishAt: state === 'scheduled' ? earliest(state) : null };
  }
  return { state: 'posted', publishAt: null };
}

/**
 * The Undo of Approve all: each post moved back to drafts, as Move to drafts does, only while it still waits. A post
 * that started posting, or another account's post, stays and is named with why.
 */
export async function cancelMany(db: Database, accountId: string, ids: string[]): Promise<CanceledMany> {
  const answer: CanceledMany = { canceled: [], kept: [] };
  for (const id of [...new Set(ids)]) {
    const result = await cancel(db, accountId, id);
    if (result.kind === 'done') {
      answer.canceled.push(id);
      continue;
    }
    if (result.kind === 'not_found') {
      // Already moved back (the Undo pressed twice, or a lost answer sent again) counts as done.
      const [row] = await db.select({ status: posts.status }).from(posts).where(and(eq(posts.id, id), eq(posts.accountId, accountId)));
      if (row?.status === 'canceled') answer.canceled.push(id);
      else answer.kept.push({ id, reason: "Builtiz couldn't find this post. It may have been moved to drafts." });
      continue;
    }
    if (result.kind === 'not_yet') {
      answer.kept.push({ id, reason: MOVE_TO_DRAFTS_UNCERTAIN });
      continue;
    }
    if (result.kind === 'refused') {
      answer.kept.push({ id, reason: refusalSentence(result, 'Nothing was changed.') });
      continue;
    }
    // This Undo does not read the network; Move to drafts on the post does (read-before-new-post.ts).
    if (result.kind === 'needs_read') {
      answer.kept.push({ id, reason: `Builtiz has to check ${RULES[result.network].name} for this post first. Nothing was changed. Open Failed and press "Move to drafts" on the post.` });
      continue;
    }
    if (result.post.state === 'checking') {
      answer.kept.push({ id, reason: checkingPostRefusal(result.post.problem) });
      continue;
    }
    answer.kept.push({ id, reason: result.post.state === 'posted' ? 'This post was posted. Nothing was changed.' : 'Builtiz is posting this now. Nothing was changed.' });
  }
  return answer;
}
