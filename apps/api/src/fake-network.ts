import type { Post } from '@builtiz/db';
import type { NetworkAdapter } from './publisher.js';

/** Stands in for X, LinkedIn and Bluesky until the real adapters exist. */
export class FakeNetwork implements NetworkAdapter {
  readonly name = 'fake';
  readonly published: Array<{ postId: string; at: Date }> = [];

  async publish(post: Post): Promise<{ externalId: string }> {
    const at = new Date();
    this.published.push({ postId: post.id, at });
    console.log(`[fake-network] published ${post.id} at ${at.toISOString()} (due ${post.publishAt.toISOString()})`);
    return { externalId: `fake-${post.id}` };
  }
}
