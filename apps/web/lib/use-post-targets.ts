'use client';

import type { Post, SocialAccount } from '@builtiz/contracts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { chooseSocialAccounts } from './drafts-api';
import { chosenAccountsSaved, type Snapshot } from './draft-saver';
import { browserStorage } from './kept-text';
import { ownedBy } from './owned-work';
import { createAccountChoice, heldAccounts, heldOnePerPostWords, onePerPostWords, openStep, type AccountChoice } from './post-targets';
import { shownName } from './shown-name';
import { say } from './toasts';
import { theSession } from './session-store';
import { readLastSet, rememberLastSet } from './social-account-choice';
import type { SocialAccountsState } from './social-accounts-store';

/**
 * The social accounts the open draft is set to post to (lib/post-targets.ts), joined to the browser: the API (one PUT
 * after the presses stop, bound to the account the draft was opened for), the set chosen last in this browser, and
 * the social accounts in memory. The chips only show `chosen`.
 */
export function usePostTargets(owner: string | null, draft: Pick<Snapshot, 'phase' | 'exists' | 'id' | 'socialAccountIds'>, social: SocialAccountsState, readPosts: () => readonly Post[]): { choice: AccountChoice; chosen: string[]; accounts: SocialAccount[] } {
  /** The accounts as last read, for the names a message says. */
  const named = useRef(social.accounts);
  named.current = social.accounts;
  /** The draft's posts as they are now (a take-off changes them and the set in one go): an account holding one keeps its place on a network that takes one per post (X). */
  const posts = useRef(readPosts);
  posts.current = readPosts;
  const [choice] = useState(() =>
    createAccountChoice({
      send: async (draftId, ids) => {
        const saved = await ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { send: (id: string, list: readonly string[]) => chooseSocialAccounts(id, list, owner) }).send(draftId, ids);
        // Opened again later from what this tab remembers, the draft shows this set.
        chosenAccountsSaved(draftId, saved.socialAccountIds);
        // The API now holds this tab's own set: a save that answers it, or still answers an older set of this tab's
        // (the draft's snapshot changes only with its next text save), is not another tab's change (openStep).
        if (opened.current === draftId) {
          if (openedWith.current) known.current.push(openedWith.current);
          openedWith.current = saved.socialAccountIds;
        }
      },
      remember: (ids) => void rememberLastSet(browserStorage(), owner, ids),
      // X takes one account per post: a second X account chosen replaces the first, and the screen says so.
      replaced: ({ network, kept, off }) => {
        const nameOf = (id: string) => {
          const account = named.current.find((one) => one.id === id);
          return account ? shownName(account) : 'the other account';
        };
        say(onePerPostWords(network, nameOf(kept), off.map(nameOf).join(', ')), { tone: 'news' });
      },
      held: () => heldAccounts(posts.current()),
      // An X account holds this post: the other one is not chosen, and the screen says why and what to do.
      refused: ({ network, held, asked }) => {
        const nameOf = (id: string) => {
          const account = named.current.find((one) => one.id === id);
          return account ? shownName(account) : 'the other account';
        };
        const state = posts.current().find((post) => post.socialAccount?.id === held && post.state !== 'failed')?.state ?? 'scheduled';
        say(heldOnePerPostWords(network, asked.map(nameOf).join(', '), nameOf(held), state), { tone: 'news' });
      },
    }),
  );
  const chosen = useSyncExternalStore(choice.subscribe, choice.chosen, choice.chosen);
  /** The draft the choice was opened for: 'new' for a draft the API does not have yet. */
  const opened = useRef<string | null>(null);
  /** The API's set this tab opened with, to notice another tab changing it. */
  const openedWith = useRef<readonly string[] | null>(null);
  /** The sets this tab knew the API to hold before its latest own send, since it opened the draft. */
  const known = useRef<(readonly string[])[]>([]);
  const ready = social.status === 'ready';
  const { phase, exists, id, socialAccountIds } = draft;
  /** True when this screen began as a new post: its first save may land before the accounts are read. */
  const startedNew = useRef<boolean | null>(null);
  if (startedNew.current === null && phase === 'ready') startedNew.current = !exists;
  useEffect(() => {
    // The draft's save has caught up with this tab's own set: the older sets are no longer news, so another tab
    // putting one of them back is seen again.
    if (socialAccountIds && openedWith.current && socialAccountIds.length === openedWith.current.length && socialAccountIds.every((id, at) => id === openedWith.current![at])) known.current = [];
    const step = openStep({ opened: opened.current, openedWith: openedWith.current, known: known.current, startedNew: !!startedNew.current, ready: ready && phase === 'ready', exists, id, saved: socialAccountIds, unsent: choice.unsent() });
    if (step.kind === 'none') return;
    const openingNew = step.kind === 'saved' ? step.openNewFirst : step.saved === null;
    const last = openingNew ? readLastSet(browserStorage(), owner) : [];
    opened.current = step.key;
    openedWith.current = step.saved;
    known.current = [];
    if (step.kind === 'saved') {
      if (step.openNewFirst) choice.open({ draftId: null, saved: null, last, accounts: social.accounts });
      choice.saved(step.draftId, step.saved);
      return;
    }
    choice.open({ draftId: step.draftId, saved: step.saved, last, accounts: social.accounts });
  }, [choice, exists, id, owner, phase, ready, social.accounts, socialAccountIds]);
  // Accounts read again: any that can no longer be chosen leave the set shown.
  useEffect(() => {
    if (ready) choice.accounts(social.accounts);
  }, [choice, ready, social.accounts]);
  // Leaving (the screen, or the page) sends the set that waits, so the next opening shows it.
  useEffect(() => {
    const send = () => void choice.flush();
    window.addEventListener('pagehide', send);
    return () => {
      window.removeEventListener('pagehide', send);
      send();
    };
  }, [choice]);
  const accounts = chosen.flatMap((chosenId) => social.accounts.filter((account) => account.id === chosenId));
  return { choice, chosen, accounts };
}
