import type { PostCounts } from '@builtiz/contracts';
import type { DraftsState } from './drafts-store';

/** Offer optional help only when the existing lists confirm an empty workspace. */
export function firstPostHelpAvailable(
  drafts: Pick<DraftsState, 'status' | 'total' | 'stale'>,
  posts: PostCounts | null,
): boolean {
  return drafts.status === 'ready' && !drafts.stale && drafts.total === 0 && posts !== null
    && posts.scheduled === 0 && posts.posted === 0 && posts.failed === 0;
}

export const FIRST_POST_GOALS = [
  {
    id: 'creator',
    name: 'My own content',
    starter: 'I finally made a tiny balcony garden. Three pots, two hours, and one very determined tomato plant. Next time I will start with fewer seeds. What are you growing this season?',
    bluesky: 'Three pots, two hours, and one determined tomato. 🍅 My balcony garden taught me to start with fewer seeds. What are you growing?',
    linkedin: 'My tiny balcony garden was a lesson in starting small. Three pots taught me more than a dozen seed packets could. Next time, I will plant a little less and give each seed more room.',
    next: 'Pick the accounts where you want to share your story.',
  },
  {
    id: 'business',
    name: 'My business',
    starter: 'A little more colour for your Saturday. Pebble Studio is hosting a paper lantern workshop at the library on Saturday afternoon. No experience needed. Just bring yourself and a friend!',
    bluesky: 'Make something bright this Saturday! Paper lanterns at the library in the afternoon. Come as you are, bring a friend. ✨',
    linkedin: 'Pebble Studio is bringing neighbours together for a beginner-friendly paper lantern workshop. Join us at the library this Saturday afternoon to make something and meet new people.',
    next: 'Pick your business accounts and preview the post.',
  },
  {
    id: 'clients',
    name: 'Client work',
    starter: 'Big news from Fern & Finch Bookshop. Our reading club is moving to Thursday evenings so more readers can join. Bring the book you’re reading this week. We will put the kettle on.',
    bluesky: 'Fern & Finch reading club has a new time! Thursday evenings. Bring your current read. Tea is on us. 📚',
    linkedin: 'Fern & Finch Bookshop is moving its reading club to Thursday evenings to make it easier for more readers to join. Everyone is welcome. Bring whatever book you have on the go.',
    next: 'Check the wording with your client. Select only the accounts you have permission to post to.',
  },
] as const;
