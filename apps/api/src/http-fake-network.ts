import type { Post } from '@builtiz/db';
import type { NetworkAdapter } from './publisher.js';

/** One create call never waits longer than this (architecture: Publishing pipeline, Send). */
export const CREATE_TIMEOUT_MS = 20_000;

/**
 * Talks to the fake network server (`apps/api/loadtest/fake-network-server.ts`)
 * over HTTP, so a test can kill the worker mid-request and still count what the
 * "network" received. Used only when FAKE_NETWORK_URL is set.
 */
export class HttpFakeNetwork implements NetworkAdapter {
  readonly name = 'fake';

  constructor(private readonly baseUrl: string) {}

  async publish(post: Post): Promise<{ externalId: string }> {
    const response = await fetch(new URL('/v1/posts', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ postId: post.id, text: post.text }),
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`fake network answered ${response.status}`);
    }
    const body = (await response.json()) as { id: string };
    return { externalId: body.id };
  }
}
