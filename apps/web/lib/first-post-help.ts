import type { PostCounts } from '@builtiz/contracts';
import type { DraftsState } from './drafts-store';

/** Offer optional help only when the existing lists confirm an empty workspace. */
export function firstPostHelpAvailable(
  drafts: Pick<DraftsState, 'status' | 'total'>,
  posts: PostCounts | null,
): boolean {
  return drafts.status === 'ready' && drafts.total === 0 && posts !== null
    && posts.scheduled === 0 && posts.posted === 0 && posts.failed === 0;
}

export const FIRST_POST_GOALS = [
  {
    id: 'creator',
    name: 'My own content',
    detail: 'Share something you learned or made.',
    starter: 'I have been working on [topic]. One thing I learned is [insight]. Next I’m trying [next step]. What would you add?',
    next: 'Choose the network where your audience is most active. Adjust the wording for any other account you select.',
  },
  {
    id: 'business',
    name: 'My business',
    detail: 'Announce a launch, offer or update.',
    starter: 'We’re introducing [update] on [date]. Here’s what changes for you: [benefit]. Find out more: [link].',
    next: 'Select the accounts for your business, review how each post will look and choose when you want to post.',
  },
  {
    id: 'clients',
    name: 'Client work',
    detail: 'Prepare a post for a client’s audience.',
    starter: '[Client name] has news: [approved update]. Here’s why it matters: [benefit]. Learn more: [link].',
    next: 'Check the wording with your client, then select only the accounts you have permission to post to. Review each version before scheduling.',
  },
] as const;
