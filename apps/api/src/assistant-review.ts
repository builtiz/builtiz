import { destinationDisplayName, telegramChatTitle } from './networks/destination-name.js';
import { createHash } from 'node:crypto';
import { ASSISTANT_POST_NOW_MINUTES, ASSISTANT_POSTS_PER_DAY, reviewAccessPath, type ReviewAccessAction, type SocialNetwork } from '@builtiz/contracts';
import { assistantSocialAccounts, drafts, inTransaction, socialAccounts, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { assistantPostsToday } from './assistant-posting.js';
import { localTime, zoneOf } from './assistant-time.js';
import type { LiveAssistant } from './assistants.js';
import { readDraft } from './drafts.js';
import { chooseImages, imagesOfDraft } from './media/post-media.js';
import { leftOutReason, type CheckPlace } from './networks/schedule-checks.js';
import { detailsOfDraft, refuseCharacters } from './networks/network-details.js';
import { refuseText, refuseTime, refuseTwoOnOne } from './posts.js';

export type ReviewAssistant = Pick<LiveAssistant, 'id' | 'accountId' | 'canPost'>;

export interface DraftReviewArgs {
  draftId: string;
  socialAccountIds: string[];
  revision?: number | undefined;
  mode?: 'schedule' | 'now' | undefined;
  publishAt?: string | undefined;
}

export type ReviewAudience = 'public' | 'members-only' | 'unlisted' | 'private' | 'Account default' | "We don't know yet";

/** A review says only the reach Builtiz can prove. Provider defaults are never guessed. */
export function reviewAudience(destination: {
  network: SocialNetwork | null;
  youtube: { visibility?: string } | null;
}): ReviewAudience {
  if (destination.network === 'youtube') {
    const visibility = destination.youtube?.visibility;
    return visibility === 'public' || visibility === 'unlisted' || visibility === 'private' ? visibility : "We don't know yet";
  }
  // The saved Telegram username may be stale, and a channel can change its visibility.
  if (destination.network === 'telegram') return "We don't know yet";
  // A bot can access a channel without knowing who else can view it.
  if (destination.network === 'discord') return "We don't know yet";
  if (destination.network && ['bluesky', 'instagram', 'linkedin'].includes(destination.network)) return 'public';
  return destination.network ? 'Account default' : "We don't know yet";
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export async function draftProposedTime(db: Pick<Database, 'select'>, accountId: string, draftId: string) {
  const [row] = await db.select({ at: drafts.proposedPublishAt }).from(drafts)
    .where(and(eq(drafts.id, draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)));
  return row?.at?.toISOString() ?? null;
}

/** A read-only view of a proposal. The snapshot detects changes. Approval must still come from the person. */
export async function readAssistantDraftReview(
  db: Database,
  appUrl: string,
  assistant: ReviewAssistant,
  args: DraftReviewArgs,
  hasPostingScope = true,
  check?: CheckPlace,
) {
  return inTransaction(db, async ({ db: tx, executor }) => {
    await executor.executeSql('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', []);
    return reviewAssistantDraftIn(tx, appUrl, assistant, args, hasPostingScope, check);
  });
}

export async function reviewAssistantDraftIn(
  db: TxDatabase, appUrl: string, assistant: ReviewAssistant, args: DraftReviewArgs, hasPostingScope: boolean, check?: CheckPlace,
) {
  const { accountId } = assistant;
  const draftId = args.draftId.toLowerCase();
  const draft = await readDraft(db, accountId, draftId);
  if (!draft) return undefined;
  const mode = args.mode ?? 'schedule';
  const ids = [...new Set(args.socialAccountIds.map((id) => id.toLowerCase()))];
  const places = ids.length > 0
    ? await db.select({ place: socialAccounts, displayName: destinationDisplayName, allowed: assistantSocialAccounts.socialAccountId }).from(socialAccounts)
      .leftJoin(assistantSocialAccounts, and(eq(assistantSocialAccounts.socialAccountId, socialAccounts.id), eq(assistantSocialAccounts.assistantId, assistant.id)))
      .where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, ids), ne(socialAccounts.status, 'disconnected')))
    : [];
  // These reads share the review transaction's single PostgreSQL connection.
  const timeZone = await zoneOf(db, accountId);
  const proposedPublishAt = await draftProposedTime(db, accountId, draftId);
  const images = await imagesOfDraft(db, draftId);
  const details = await detailsOfDraft(db, draftId);
  const time = mode === 'schedule' ? args.publishAt ?? proposedPublishAt : null;
  const at = time && ISO_TIME.test(time) ? new Date(time) : null;
  const publishAt = at && Number.isFinite(at.getTime()) ? at.toISOString() : null;
  const blockers: string[] = [];
  if (args.revision !== undefined && args.revision !== draft.revision) blockers.push('This draft changed. Review the latest version.');
  if (!ids.length) blockers.push('Choose the social accounts for this post.');
  if (mode === 'now' && args.publishAt !== undefined) blockers.push('Choose Schedule to use a specific time.');
  if (mode === 'schedule') {
    if (!publishAt) blockers.push(time ? 'Send a date and time with its time zone offset.' : 'Choose a time for this post.');
    else {
      const timeProblem = refuseTime(new Date(publishAt));
      if (timeProblem) blockers.push(timeProblem);
      else if (Date.parse(publishAt) < Date.now() + ASSISTANT_POST_NOW_MINUTES * 60_000) {
        blockers.push(`Choose a time at least ${ASSISTANT_POST_NOW_MINUTES} minutes away, or choose Post now.`);
      }
    }
  }
  if (assistant.canPost && hasPostingScope && await assistantPostsToday(db, accountId) >= ASSISTANT_POSTS_PER_DAY) {
    blockers.push(`Your AI assistants reached the daily limit of ${ASSISTANT_POSTS_PER_DAY} scheduling or posting requests. Schedule in Write or try again tomorrow.`);
  }
  const duplicateNetwork = refuseTwoOnOne([
    ...places.map(({ place }) => place),
    ...draft.posts.flatMap((post) => post.state !== 'failed' && post.socialAccount
      ? [{ id: post.socialAccount.id, network: post.socialAccount.network }]
      : []),
  ]);
  if (duplicateNetwork) blockers.push(duplicateNetwork.reason);

  const byId = new Map(places.map((entry) => [entry.place.id, entry]));
  const destinations = ids.map((socialAccountId) => {
    const entry = byId.get(socialAccountId);
    if (!entry) return {
      socialAccountId, network: null, handle: null, name: null, text: null, formatted: false, media: [], youtube: null,
      audience: "We don't know yet" as const,
      blockers: ['This social account is unavailable. Check the connected accounts in Builtiz.'],
    };
    const { place, displayName, allowed } = entry;
    const { network } = place;
    const text = draft.versions[network] ?? draft.text;
    const formatted = draft.versions[network] === undefined ? draft.formatted ?? false : draft.formattedVersions?.includes(network) ?? false;
    const media = chooseImages(network, draft.media ?? [], draft.mediaChoices ?? {}).map((file) => ({
      id: file.id,
      kind: file.kind,
      alt: file.description,
    }));
    const pictured = images(network, text);
    const chosen = details(network, socialAccountId);
    const blockers: string[] = [];
    if (network !== 'tiktok' && !assistant.canPost) blockers.push('This assistant can only write drafts. Schedule the post in Builtiz.');
    else if (network !== 'tiktok' && !allowed) blockers.push('This assistant needs permission to post to this account. Check AI assistants in Builtiz Settings.');
    if (!hasPostingScope && network !== 'tiktok') {
      blockers.push(assistant.canPost && allowed
        ? 'Reconnect Builtiz in this assistant to use its posting permission.'
        : 'To post from this assistant, update its access and then reconnect Builtiz in the assistant.');
    }
    if (place.status !== 'connected') blockers.push('Reconnect this social account in Builtiz before sending the post.');
    if (network === 'tiktok') blockers.push('Schedule this TikTok post in Builtiz, where TikTok asks you to agree to its terms.');
    const wordsProblem = refuseText(text, network, place.textMax, media.length, formatted) ?? refuseCharacters(network, text);
    if (wordsProblem) blockers.push(wordsProblem);
    if ('refusal' in pictured) blockers.push([pictured.refusal.reason, pictured.refusal.more].filter(Boolean).join(' '));
    if ('refusal' in chosen) blockers.push([chosen.refusal.reason, chosen.refusal.more].filter(Boolean).join(' '));
    const earlier = draft.posts.find((post) => post.socialAccount?.id === socialAccountId && (post.state !== 'failed' || post.earlierMayPost));
    if (earlier) blockers.push('This draft already has a post for this account. Check its status in Builtiz before trying again.');

    const youtube = network === 'youtube' ? draft.networkDetails?.youtube ?? null : null;
    const handle = place.handle || null;
    return {
      socialAccountId, network, handle, name: displayName || null, text, formatted, media,
      ...(network === 'telegram' && displayName !== place.name ? { telegramChatTitle: telegramChatTitle(place) } : {}),
      youtube,
      audience: reviewAudience({ network, youtube }),
      blockers,
    };
  });
  if (check && blockers.length === 0) {
    const when = publishAt ? new Date(publishAt) : new Date((await db.execute<{ at: Date | string }>(
      sql`select clock_timestamp() + make_interval(mins => ${ASSISTANT_POST_NOW_MINUTES}) as at`,
    )).rows[0]!.at);
    const earlier: SocialNetwork[] = [];
    for (const destination of destinations) {
      if (!destination.network || destination.text === null || destination.blockers.length > 0) continue;
      const place = byId.get(destination.socialAccountId)!.place;
      const result = await check(db, {
        place, text: destination.text, imageCount: destination.media.length, publishAt: when, draftId, lock: false, earlier,
      });
      if (result.kind === 'fits') earlier.push(place.network);
      else {
        const otherNetwork = destinations.some((other) => other.network !== null && other.network !== destination.network);
        const { reason, more } = leftOutReason(place.network, result, mode === 'now', otherNetwork, { timeZone });
        destination.blockers.push(`${reason} ${more}`);
      }
    }
  }
  const data = {
    draftId, revision: draft.revision, title: draft.title, timeZone, mode, publishAt,
    publishAtLocal: publishAt && timeZone ? localTime(publishAt, timeZone) : null,
    ready: blockers.length === 0 && destinations.every((destination) => destination.blockers.length === 0),
    blockers,
    destinations,
  };
  const snapshot = createHash('sha256').update(JSON.stringify({
    ...data, accountId, assistantId: assistant.id, canPost: assistant.canPost, hasPostingScope,
    providerAccounts: ids.flatMap((id) => {
      const entry = byId.get(id);
      if (!entry) return [];
      const { place: { networkAccountId, status, textMax }, allowed } = entry;
      return [{ id, networkAccountId, status, textMax, allowed }];
    }),
  })).digest('base64url');
  const query = new URLSearchParams({ assistant: assistant.id, mode, snapshot });
  for (const id of ids) query.append('destination', id);
  if (args.publishAt !== undefined) query.set('at', args.publishAt);
  if (args.revision !== undefined) query.set('revision', String(args.revision));
  if (!hasPostingScope) query.set('scope', '0');
  // Navigation is derived from owned rows. Leave the review snapshot about the post and its checks.
  const reviewedDestinations = destinations.map(destination => {
    const entry = byId.get(destination.socialAccountId);
    if (!entry) return destination;
    const accessActions: ReviewAccessAction[] = [];
    const addAccess = (kind: ReviewAccessAction['kind']) => {
      accessActions.push({ kind, link: `${appUrl}${reviewAccessPath(kind, assistant.id, destination.socialAccountId)}` });
    };
    if (destination.network !== 'tiktok' && (!assistant.canPost || !entry.allowed)) {
      addAccess('assistant');
    }
    if (entry.place.status !== 'connected') addAccess('social');
    return accessActions.length ? { ...destination, accessActions } : destination;
  });
  return { ...data, destinations: reviewedDestinations, snapshot, link: `${appUrl}/drafts/${draftId}/review?${query}` };
}
