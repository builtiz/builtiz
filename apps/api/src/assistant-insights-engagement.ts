import { readBlueskyEngagement, readMastodonEngagement, type Http } from '@builtiz/connectors';
import type { PostEngagement } from '@builtiz/contracts';
import { postEngagementObservations, type Database } from '@builtiz/db';
import { and, desc, eq } from 'drizzle-orm';
import { callLimitsOf } from './call-limit.js';
import { outageOver, reportOutage } from './error-reports.js';
import { readPostForEngagement } from './posts.js';

const ENGAGEMENT_READS_PER_MINUTE = 12;
const HOUR_MS = 3_600_000;

type EngagementAnswer =
  | { kind: 'not_found' }
  | { kind: 'limited'; retryAfterSeconds: number }
  | { kind: 'outage'; network?: 'bluesky' | 'mastodon' }
  | { kind: 'read'; counts: PostEngagement; observedAt: string | null };

/** The web app and MCP share ownership checks, provider behavior, and the account's read limit. */
export async function readEngagement(db: Database, http: Http, accountId: string, postId: string): Promise<EngagementAnswer> {
  const post = await readPostForEngagement(db, accountId, postId);
  if (!post) return { kind: 'not_found' };
  const unavailable = { kind: 'read', counts: { status: 'unavailable' }, observedAt: null } as const;
  if (!post.externalId) return unavailable;

  const counted = await callLimitsOf(db).take(`post-engagement:${accountId}`, ENGAGEMENT_READS_PER_MINUTE, 60)
    .catch((error: unknown) => {
      reportOutage('post-engagement-count', error, { where: 'api' });
      return null;
    });
  if (!counted) return { kind: 'outage' };
  outageOver('post-engagement-count');
  if (!counted.allowed) return { kind: 'limited', retryAfterSeconds: counted.retryAfterSeconds };

  let counts: Extract<PostEngagement, { status: 'available' }>;
  const network = post.network === 'mastodon' ? 'mastodon' : 'bluesky';
  if (network === 'mastodon') {
    if (!post.serverUrl || !post.networkAccountId) return unavailable;
    const result = await readMastodonEngagement(http, post.serverUrl, post.externalId, post.networkAccountId, post.handle);
    if (result.kind === 'unavailable') return { kind: 'outage', network };
    if (result.kind !== 'available') return unavailable;
    const { favourites, replies, boosts, acceptedQuotes } = result;
    counts = { status: 'available', network, favourites, replies, boosts, acceptedQuotes };
  } else {
    const batch = await readBlueskyEngagement(http, [post.externalId]);
    if (batch.kind === 'unavailable') return { kind: 'outage', network };
    const found = batch.posts.get(post.externalId);
    if (!found) return unavailable;
    counts = { status: 'available', ...found };
  }

  const observedAt = new Date();
  const metrics: Record<string, number | null> = 'network' in counts
    ? { favourites: counts.favourites, replies: counts.replies, boosts: counts.boosts, acceptedQuotes: counts.acceptedQuotes }
    : { likes: counts.likes, replies: counts.replies, reposts: counts.reposts, quotes: counts.quotes };
  if (Object.values(metrics).some((value) => value !== null)) {
    // A successful read survives a failed history write. The snapshot contains counts only.
    await db.insert(postEngagementObservations).values({
      accountId, postId, network, observedAt, hour: new Date(Math.floor(observedAt.getTime() / HOUR_MS) * HOUR_MS), counts: metrics,
    }).onConflictDoNothing().then(() => outageOver('post-engagement-observation')).catch((error: unknown) => {
      reportOutage('post-engagement-observation', error, { where: 'api' });
    });
  }
  return { kind: 'read', counts, observedAt: observedAt.toISOString() };
}

export async function readEngagementHistory(db: Database, accountId: string, postId: string) {
  const observations = await db.select({
    network: postEngagementObservations.network,
    counts: postEngagementObservations.counts,
    observedAt: postEngagementObservations.observedAt,
  }).from(postEngagementObservations).where(and(
    eq(postEngagementObservations.accountId, accountId),
    eq(postEngagementObservations.postId, postId),
  )).orderBy(desc(postEngagementObservations.hour)).limit(31);
  return { observations: observations.slice(0, 30).map((item) => ({ ...item, observedAt: item.observedAt.toISOString() })), complete: observations.length <= 30 };
}
