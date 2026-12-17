'use client';

import { UNDO_SECONDS, type Post, type PostSummary, type SocialAccount } from '@builtiz/contracts';
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { refreshCalendar } from './calendar-store';
import { readDraft } from './drafts-api';
import { giveNewTimes, givenWords, type MissedDeps, type MissedScope, type RecoverMissedInput } from './missed-posts';
import { NotThisAccount, ownedBy } from './owned-work';
import { ApiRefusal, listPostRange, listPosts, recoverMissedPost, sentenceOf } from './posts-api';
import { loadCounts, postScheduledAgain, refreshPostLists } from './posts-store';
import { theSession } from './session-store';
import { testPostsMovedWords } from './social-accounts';
import { undoTestNetworkPostsMove, type MovedPosts } from './social-accounts-api';
import { loadSocialAccounts } from './social-accounts-store';
import { offersUndo, undoForMove } from './test-posts-undo';
import { failureToast, say } from './toasts';
import { setOpenDraftPost } from './use-draft-saver';

/**
 * Two actions on many posts at once, joined to the API, the lists in memory and the toasts: the Undo of "Move
 * them to Bluesky" (rule: lib/test-posts-undo.ts) and one press for missed posts (rule: lib/missed-posts.ts).
 * Both outlive the screen they were pressed on (a toast stays, a run goes on), so both are bound to the account
 * they started for (lib/owned-work.ts): once another account is signed in here, they send nothing and write to no list.
 */

const UNDO_MS = UNDO_SECONDS * 1000;
const NOT_YOURS = 'You are signed in to another account now. Nothing was changed.';
const stillTheirs = (owner: string | null) => theSession().stillSignedInAs(owner);
const signedInAs = (owner: string | null) => () => (stillTheirs(owner) ? owner : null);

/**
 * The message after the move, with Undo for 30 seconds when something was moved. Undo sends back the value the
 * move answered, which names exactly the posts it moved; the notice then returns with its count, and the lists
 * and the Calendar read again. One Undo, one message: once it worked, a later press only closes the message.
 */
export function movedWithUndo(moved: MovedPosts, to: Pick<SocialAccount, 'id' | 'network'>, owner: string | null): void {
  const words = testPostsMovedWords(moved.moved, to);
  if (!offersUndo(moved)) return say(words, { tone: 'worked' });
  const id = `test-posts-moved-${to.id}`;
  const api = ownedBy(owner, signedInAs(owner), { undo: (accountId: string, undo: string) => undoTestNetworkPostsMove(accountId, undo, owner) });
  const press = undoForMove(
    {
      undo: api.undo,
      stillTheirs: () => stillTheirs(owner),
      putBack: () => {
        loadSocialAccounts(true);
        refreshPostLists();
        refreshCalendar();
      },
    },
    { accountId: to.id, moved: moved.moved, undo: moved.undo },
  );
  const run = async () => {
    const result = await press();
    // A press while one is on its way, or another account is signed in: the press does nothing.
    if (result.kind === 'busy' || result.kind === 'not_theirs') return;
    // Nothing answered: the same message says so, with Try again while its 30 seconds last.
    if (result.kind === 'failed') return say(result.words, { tone: 'failed', id, action: { label: 'Try again', onClick: () => void run() } });
    toast.dismiss(id);
    // Used up already: the message closes, and nothing more is said.
    if (result.kind === 'used') return;
    if (result.kind === 'refused') return failureToast(result.words);
    say(result.words, { tone: 'worked' });
  };
  say(words, {
    tone: 'done',
    id,
    duration: UNDO_MS,
    // The message stays until the Undo is settled.
    undoWaits: true,
    undo: () => void run(),
  });
}

// ---------------------------------------------------------------------------------------------------------
// One press for missed posts
// ---------------------------------------------------------------------------------------------------------

let giving = false;
const listeners = new Set<() => void>();
function setGiving(next: boolean): void {
  giving = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while a press is giving new times: its button says "Scheduling…" and refuses a second press. */
export function useGivingNewTimes(): boolean {
  return useSyncExternalStore(subscribe, () => giving, () => false);
}

/**
 * Gives the posts that missed their time new ones, for the account `owner`, with times on the clock of `zone`.
 * `scope`: from the Scheduled list's notice, exactly the posts it counted; from the message after a reconnect,
 * that social account's missed posts, read again (the list in memory may be older than the reconnect).
 * One run at a time. Afterwards the lists, the counts and the Calendar in memory are right, and the social
 * accounts are read again quietly (their counts of posts on hold changed).
 */
export async function giveNewTimesNow(owner: string | null, zone: string, scope: MissedScope): Promise<void> {
  if (giving) return;
  setGiving(true);
  const api = ownedBy(owner, signedInAs(owner), {
    readPage: (after: string | null) => listPosts('scheduled', after, owner),
    readUpcoming: async (from: number, to: number) => (await listPostRange(from, to, owner)).posts,
    readDraft: (draftId: string) => readDraft(draftId, owner),
    schedule: (draftId: string, input: RecoverMissedInput) => recoverMissedPost(draftId, input, owner),
  });
  const deps: MissedDeps = {
    ...api,
    now: Date.now,
    zone,
    stillTheirs: () => stillTheirs(owner),
    reviewAfter: (problem) => {
      if (!(problem instanceof ApiRefusal)) return;
      if (problem.status === 404) return 'reload';
      if (problem.status === 409 && problem.code === 'missed_post_changed') return 'changed';
    },
    sentenceOf: (problem, otherwise) => (problem instanceof NotThisAccount ? NOT_YOURS : sentenceOf(problem, otherwise)),
    placed: (held: PostSummary, post: Post) => {
      postScheduledAgain(held.id, post, owner);
      // The post's own pane, when it is the one open, shows the new post.
      setOpenDraftPost(post.draftId, post);
    },
  };
  let result: Awaited<ReturnType<typeof giveNewTimes>>;
  try {
    result = await giveNewTimes(deps, scope);
  } finally {
    setGiving(false);
  }
  if (result.kind === 'not_theirs' || !stillTheirs(owner)) return;
  if (result.kind === 'unconfirmed' || result.kind === 'review') {
    // The first row may already have changed. Refresh what is visible without sending it again.
    refreshPostLists();
    refreshCalendar();
    loadSocialAccounts(true);
  } else if (result.kind === 'given' && (result.scheduled.length > 0 || result.onHold)) {
    // Once, at the end: the counts beside the lists, and the social accounts' counts of posts on hold.
    loadCounts();
    loadSocialAccounts(true);
  } else if (result.kind === 'given' && result.total === 0) {
    // The list on screen said otherwise: it is read again behind its rows.
    refreshPostLists();
  }
  const said = givenWords(result, zone, Date.now());
  if (said.words) say(said.words, { tone: 'worked' });
  if (said.refusal) failureToast(said.refusal);
}
