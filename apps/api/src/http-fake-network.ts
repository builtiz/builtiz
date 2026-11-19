import type { Post } from '@builtiz/db';
import { postJson } from './http-client.js';
import type { NetworkAdapter } from './publisher.js';

/** One create call never waits longer than this (architecture: Publishing pipeline, Send). */
export const CREATE_TIMEOUT_MS = 20_000;

/**
 * Talks to the fake network server (`apps/api/loadtest/fake-network-server.ts`)
 * over HTTP, through the shared client that decides "not sent" or "unknown", so a
 * test can kill the worker mid-request and still count what the "network" received.
 * Used only when FAKE_NETWORK_URL is set.
 */
export class HttpFakeNetwork implements NetworkAdapter {
  readonly name = 'fake';

  constructor(private readonly baseUrl: string) {}

  async publish(post: Post, signal?: AbortSignal): Promise<{ externalId: string }> {
    const { body } = await postJson(
      new URL('/v1/posts', this.baseUrl).toString(),
      { postId: post.id, accountId: post.accountId, text: post.text },
      { timeoutMs: CREATE_TIMEOUT_MS, ...(signal ? { signal } : {}) },
    );
    return { externalId: (body as { id: string }).id };
  }

  /** An exact read by our post ID, like Bluesky's record key. */
  async findPost(post: Post): Promise<'found' | 'absent'> {
    const url = new URL('/v1/posts', this.baseUrl);
    url.searchParams.set('postId', post.id);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`fake network read answered ${response.status}`);
    const { records } = (await response.json()) as { records: unknown[] };
    return records.length > 0 ? 'found' : 'absent';
  }
}
