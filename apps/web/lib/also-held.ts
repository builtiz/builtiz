import type { Post, PostSummary } from '@builtiz/contracts';

/** What the message needs of a post, and what says whether it is still true of it. */
export type AlsoHeldPost = Pick<Post, 'id' | 'draftId' | 'publishAt' | 'state' | 'problem'> & Partial<Pick<Post, 'network' | 'planUntil'>>;

const heldForPlan = (post: Pick<PostSummary, 'state' | 'problem'>) => post.state === 'on_hold' && post.problem === 'needs_plan';

/**
 * The posts the "now on hold" message is about (a change left them waiting for the plan, `Post.alsoChanged`), so the
 * message is true for as long as it shows. A post leaves it when it is seen no longer on hold for the plan (a later
 * change freed a place), at another time (the person moved that very post, and its own message says where it stands),
 * or moved to drafts. The message is said again for the posts that remain, and closed only when none does: one post
 * released never takes away the words about the others.
 *
 * `show` says the message for these posts; `close` takes it away; `showing` is false once the person closed it, and
 * then it is not opened again for posts they were already told about.
 */
export function createAlsoHeld(deps: { show: (posts: AlsoHeldPost[]) => void; close: () => void; showing: () => boolean }) {
  const known = new Map<string, AlsoHeldPost>();
  const again = () => {
    if (known.size === 0) return deps.close();
    if (deps.showing()) deps.show([...known.values()]);
    // Closed by the person: what it named is forgotten, so a later change names only its own posts.
    else known.clear();
  };
  return {
    /** A change's answer named these posts: those now on hold for the plan are said, with the ones still held from before. */
    named(posts: readonly AlsoHeldPost[]): void {
      if (!deps.showing()) known.clear();
      let added = false;
      let left = false;
      for (const post of posts) {
        if (heldForPlan(post)) {
          known.set(post.id, post);
          added = true;
        } else if (known.delete(post.id)) left = true;
      }
      if (added) deps.show([...known.values()]);
      else if (left) again();
    },
    /** Rows as any screen now has them: a post no longer held for the plan, or at another time, leaves the message. */
    seen(rows: readonly Pick<PostSummary, 'id' | 'publishAt' | 'state' | 'problem'>[]): void {
      let left = false;
      for (const row of rows) {
        const post = known.get(row.id);
        // Times are compared as moments: a list row and a post's own answer may write the same one differently.
        if (post && (!heldForPlan(row) || Date.parse(row.publishAt) !== Date.parse(post.publishAt))) left = known.delete(row.id) || left;
      }
      if (left) again();
    },
    /** A post was moved to drafts. */
    gone(id: string): void {
      if (known.delete(id)) again();
    },
    /** Another account's change is next: nothing of the last one's is kept or shown. */
    reset(): void {
      if (known.size > 0) deps.close();
      known.clear();
    },
  };
}
