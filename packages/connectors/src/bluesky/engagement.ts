import type { Http, HttpAnswer } from '../contract.js';
import { isHandle } from './identity.js';
import { isTid } from './tid.js';

export const BLUESKY_ENGAGEMENT_BATCH_SIZE = 25;
const ENDPOINT = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts';
const POST_URI = /^at:\/\/did:(?:plc:[a-z2-7]{24}|web:([a-z0-9.-]{1,253}))\/app\.bsky\.feed\.post\//;
const POST_VIEW = 'app.bsky.feed.defs#postView';

export interface BlueskyEngagement {
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
}

export type BlueskyEngagementBatch =
  | { kind: 'read'; posts: ReadonlyMap<string, BlueskyEngagement | null> }
  | { kind: 'unavailable'; reason: 'request_failed' | 'invalid_response' }
  | { kind: 'unavailable'; reason: 'http'; status: number };

function isPostUri(value: string): boolean {
  const prefix = POST_URI.exec(value);
  if (!prefix || (prefix[1] !== undefined && !isHandle(prefix[1]))) return false;
  const key = value.slice(prefix[0].length);
  return key.length === 13 && isTid(key);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function responsePosts(body: Buffer): unknown[] | null {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'));
    return object(value) && Array.isArray(value.posts) ? value.posts : null;
  } catch {
    return null;
  }
}

/**
 * Read at most the first 25 unique stored Bluesky post AT URIs via the server's guarded HTTP transport.
 * A null row means AppView did not return a usable view for that URI. A null count means it gave no usable count.
 */
export async function readBlueskyEngagement(http: Http, externalIds: readonly (string | null)[], signal?: AbortSignal): Promise<BlueskyEngagementBatch> {
  const posts = new Map<string, BlueskyEngagement | null>();
  for (const uri of externalIds) {
    if (uri !== null && isPostUri(uri)) posts.set(uri, null);
    if (posts.size === BLUESKY_ENGAGEMENT_BATCH_SIZE) break;
  }
  if (posts.size === 0) return { kind: 'read', posts };

  const url = new URL(ENDPOINT);
  for (const uri of posts.keys()) url.searchParams.append('uris', uri);

  let answer: HttpAnswer;
  try {
    answer = await http.request({ method: 'GET', url: url.href, timeoutMs: 5_000, maxBytes: 1_000_000, signal });
  } catch {
    return { kind: 'unavailable', reason: 'request_failed' };
  }
  if (answer.status !== 200) return { kind: 'unavailable', reason: 'http', status: answer.status };

  const views = responsePosts(answer.body);
  if (!views) return { kind: 'unavailable', reason: 'invalid_response' };
  for (const view of views) {
    if (!object(view) || typeof view.uri !== 'string' || posts.get(view.uri) !== null) continue;
    if (view.$type !== undefined && view.$type !== POST_VIEW) continue;
    posts.set(view.uri, {
      likes: count(view.likeCount),
      replies: count(view.replyCount),
      reposts: count(view.repostCount),
      quotes: count(view.quoteCount),
    });
  }
  return { kind: 'read', posts };
}
