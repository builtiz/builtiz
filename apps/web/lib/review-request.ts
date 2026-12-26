import { SOCIAL_NETWORKS, type ReviewAccessAction, type SocialNetwork } from '@builtiz/contracts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Params = Record<string, string | string[] | undefined>;
export function reviewRequest(draftId: string, params: Params) {
  const { assistant, mode, snapshot, destination, scope, revision, at } = params;
  const ids = typeof destination === 'string' ? [destination] : destination;
  if (!uuid.test(draftId) || typeof assistant !== 'string' || !uuid.test(assistant) ||
    (mode !== 'schedule' && mode !== 'now') || typeof snapshot !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(snapshot) ||
    !ids?.length || ids.length > 50 || ids.some(id => !uuid.test(id)) || new Set(ids.map(id => id.toLowerCase())).size !== ids.length ||
    (scope !== undefined && scope !== '0') || (at !== undefined && (mode !== 'schedule' || typeof at !== 'string')) ||
    (revision !== undefined && (typeof revision !== 'string' || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))))) return null;
  return { draftId, assistant, mode, snapshot, socialAccountIds: ids, ...(scope ? { scope } : {}),
    ...(revision !== undefined ? { revision: Number(revision) } : {}), ...(at !== undefined ? { publishAt: at } : {}) };
}
export type ReviewRequest = NonNullable<ReturnType<typeof reviewRequest>>;
interface Destination {
  socialAccountId: string;
  network: SocialNetwork | null;
  name: string | null;
  telegramChatTitle?: string;
  handle: string | null;
  text: string | null;
  formatted: boolean;
  media: { id: string; kind: string; alt?: string | null }[];
  youtube: Record<string, unknown> | null;
  audience?: 'public' | 'members-only' | 'unlisted' | 'private' | 'Account default' | "We don't know yet";
  blockers: string[];
  accessActions?: ReviewAccessAction[];
}
export interface ReviewedPost {
  draftId: string;
  title: string;
  revision: number;
  ready: boolean;
  mode: 'schedule' | 'now';
  publishAt: string | null;
  timeZone: string | null;
  snapshot: string;
  confirmation?: string;
  blockers: string[];
  destinations: Destination[];
}
const strings = (value: unknown) => Array.isArray(value) && value.every(v => typeof v === 'string');
const nullable = (value: unknown) => value === null || typeof value === 'string';
const audiences: NonNullable<Destination['audience']>[] = ['public', 'members-only', 'unlisted', 'private', 'Account default', "We don't know yet"];
function hasAudience(v: Destination) {
  return v.audience === undefined || audiences.includes(v.audience);
}
function isDestination(v: Destination | null, id: string | undefined) {
  return v && v.socialAccountId === id && (v.network === null || SOCIAL_NETWORKS.includes(v.network)) &&
    nullable(v.name) && nullable(v.handle) && nullable(v.text) && typeof v.formatted === 'boolean' && strings(v.blockers) &&
    hasAudience(v) &&
    (v.telegramChatTitle === undefined || (v.network === 'telegram' && !v.handle && typeof v.telegramChatTitle === 'string')) &&
    (v.accessActions === undefined || (Array.isArray(v.accessActions) && v.accessActions.every(action =>
      action && (action.kind === 'assistant' || action.kind === 'social') && typeof action.link === 'string'))) &&
    Array.isArray(v.media) && v.media.every(m => m && typeof m.id === 'string' && uuid.test(m.id) &&
      typeof m.kind === 'string' && (m.alt === undefined || nullable(m.alt))) &&
    (v.youtube === null || (typeof v.youtube === 'object' && !Array.isArray(v.youtube)));
}
// An invalid requested time comes back as a blocked preview with no instant.
// Show the correction instead of retrying the same input, never a confirmation.
function matchesTime(v: ReviewedPost, input: ReviewRequest) {
  if (input.mode === 'now') return v.publishAt === null;
  if (input.publishAt === undefined) return true;
  if (v.publishAt !== null) return Date.parse(v.publishAt) === Date.parse(input.publishAt);
  return !v.ready && !v.confirmation && v.blockers.some(reason =>
    reason === 'Send a date and time with its time zone offset.' || reason === 'Choose a time for this post.');
}

function matchesReviewShape(value: unknown, input: ReviewRequest, exactVersion: boolean): value is ReviewedPost {
  const v = value as ReviewedPost;
  return !!v && v.draftId === input.draftId && v.mode === input.mode && typeof v.title === 'string' &&
    Number.isSafeInteger(v.revision) && (!exactVersion || input.revision === undefined || input.revision === v.revision) &&
    typeof v.snapshot === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v.snapshot) &&
    (!exactVersion || v.snapshot === input.snapshot) && typeof v.ready === 'boolean' && nullable(v.timeZone) &&
    (v.publishAt === null || (typeof v.publishAt === 'string' && Number.isFinite(Date.parse(v.publishAt)))) &&
    strings(v.blockers) && matchesTime(v, input) && Array.isArray(v.destinations) && v.destinations.length === input.socialAccountIds.length &&
    v.destinations.every((d, i) => isDestination(d, input.socialAccountIds[i])) &&
    (!v.ready || (input.scope !== '0' && typeof v.confirmation === 'string' && !!v.confirmation &&
      v.blockers.length === 0 && (v.mode === 'now' ? v.publishAt === null : !!v.publishAt) &&
      v.destinations.every(d => d.network && d.text !== null && !d.blockers.length)));
}

export function matchesReview(value: unknown, input: ReviewRequest): value is ReviewedPost {
  return matchesReviewShape(value, input, true);
}

/** A read-only retry may return the latest saved revision and snapshot after an older review expired. */
export function matchesFreshReview(value: unknown, input: ReviewRequest): value is ReviewedPost {
  const review = value as ReviewedPost;
  return matchesReviewShape(value, input, false) && (input.revision === undefined || review.revision >= input.revision);
}
