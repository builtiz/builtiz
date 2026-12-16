import { posts, type Database } from '@builtiz/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import { KeysCannotRead, type TokenKeys } from './secrets.js';

/** What an upload address is encrypted with, so it can be read back only as this post's. */
export function sessionContext(postId: string): string {
  return `posts:${postId}:upload_session_url`;
}

/**
 * Stores every open upload (`posts.upload_session_url`, YouTube's upload in parts) again under the newest key, for
 * `rekey`: left under the old key, the upload could not be read once that key is removed, and its post could not
 * settle. Each write names the value it read, so an upload the post let go of meanwhile (posted, failed, moved to
 * drafts) is never brought back. One no key reads is counted and left as it is. `beforeWrite` is a test's seam.
 */
export async function reencryptUploadSessions(db: Database, keys: TokenKeys, beforeWrite?: (postId: string) => Promise<void>): Promise<{ stored: number; unreadable: number }> {
  const rows = await db.select({ id: posts.id, url: posts.uploadSessionUrl }).from(posts).where(isNotNull(posts.uploadSessionUrl));
  let stored = 0;
  let unreadable = 0;
  for (const { id, url } of rows) {
    if (!url) continue;
    let session: string;
    try {
      session = keys.decrypt(url, sessionContext(id));
    } catch (error) {
      if (!(error instanceof KeysCannotRead)) throw error;
      unreadable += 1;
      continue;
    }
    await beforeWrite?.(id);
    const written = await db
      .update(posts)
      .set({ uploadSessionUrl: keys.encrypt(session, sessionContext(id)) })
      .where(and(eq(posts.id, id), eq(posts.uploadSessionUrl, url)))
      .returning({ id: posts.id });
    stored += written.length;
  }
  return { stored, unreadable };
}
