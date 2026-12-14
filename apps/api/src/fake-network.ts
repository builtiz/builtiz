import type { Post } from '@builtiz/db';
import { SendError } from './http-client.js';
import type { TestNetworkPrepared } from './networks/network-router.js';
import type { NetworkAdapter } from './publisher.js';

/**
 * What the next create call does.
 * ok: stored, confirmed. not_sent: refused before anything left. rejected: a definite refusal.
 * lost_reply: stored, but the reply never came. unknown_unsent: an unclear error, nothing stored.
 */
export type FakeStep = 'ok' | 'not_sent' | 'rejected' | 'lost_reply' | 'unknown_unsent';

/** Stands in for X, LinkedIn and Bluesky in tests, in the same process. Checks are exact, like Bluesky's. */
export class FakeNetwork implements NetworkAdapter {
  readonly name = 'fake';
  /**
   * Every post the network stored, in order. `images`: what it was given of a post with images, in the post's
   * order (the file's id, its description and its size, never its bytes: this lives in the worker's memory).
   */
  readonly published: Array<{ postId: string; at: Date; images?: Array<{ id: string; description: string; contentType: string; bytes: number }> }> = [];
  calls = 0;
  private readonly script: FakeStep[] = [];
  private failingReads = 0;

  /** Scripts the next create calls; any call past the script succeeds. */
  next(...steps: FakeStep[]): this {
    this.script.push(...steps);
    return this;
  }

  /** The next `n` checks fail as a read error would. */
  failReads(n: number): this {
    this.failingReads = n;
    return this;
  }

  records(postId: string): number {
    return this.published.filter((p) => p.postId === postId).length;
  }

  async publish(post: Post, _signal?: AbortSignal, prepared?: unknown): Promise<{ externalId: string }> {
    this.calls += 1;
    const step = this.script.shift() ?? 'ok';
    // The images the engine read and checked for this post (network-router.ts, `prepare`), when it has any.
    const media = (prepared as Partial<TestNetworkPrepared> | undefined)?.media;
    const images = media?.map((image) => ({ id: image.id, description: image.description, contentType: image.contentType, bytes: image.bytes?.length ?? 0 }));
    const store = () => this.published.push({ postId: post.id, at: new Date(), ...(images?.length ? { images } : {}) });
    switch (step) {
      case 'ok':
        store();
        return { externalId: `fake-${post.id}` };
      case 'not_sent':
        throw new SendError('not_sent', 'connect ECONNREFUSED');
      case 'rejected':
        throw new SendError('rejected', 'answered 400: duplicate content', 400);
      case 'lost_reply':
        store();
        throw new SendError('unknown', 'socket hang up');
      case 'unknown_unsent':
        throw new SendError('unknown', 'answered 503', 503);
    }
  }

  async findPost(post: Post): Promise<'found' | 'absent'> {
    if (this.failingReads > 0) {
      this.failingReads -= 1;
      throw new Error('read failed: 503');
    }
    return this.records(post.id) > 0 ? 'found' : 'absent';
  }
}
