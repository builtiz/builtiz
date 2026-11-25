'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { chooseSocialAccounts } from './drafts-api';
import { chosenAccountsSaved, type Snapshot } from './draft-saver';
import { browserStorage } from './kept-text';
import { ownedBy } from './owned-work';
import { createAccountChoice, type AccountChoice } from './post-targets';
import { theSession } from './session-store';
import { readLastSet, rememberLastSet } from './social-account-choice';
import type { SocialAccountsState } from './social-accounts-store';

/**
 * The social accounts the open draft is set to post to (lib/post-targets.ts), joined to the browser: the API (one PUT
 * after the presses stop, bound to the account the draft was opened for), the set chosen last in this browser, and
 * the social accounts in memory. The chips only show `chosen`.
 */
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, index) => one === b[index]);

export function usePostTargets(owner: string | null, draft: Pick<Snapshot, 'phase' | 'exists' | 'id' | 'socialAccountIds'>, social: SocialAccountsState): { choice: AccountChoice; chosen: string[]; accounts: SocialAccount[] } {
  const [choice] = useState(() =>
    createAccountChoice({
      send: async (draftId, ids) => {
        const saved = await ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { send: (id: string, list: readonly string[]) => chooseSocialAccounts(id, list, owner) }).send(draftId, ids);
        // Opened again later from what this tab remembers, the draft shows this set.
        chosenAccountsSaved(draftId, saved.socialAccountIds);
      },
      remember: (ids) => void rememberLastSet(browserStorage(), owner, ids),
    }),
  );
  const chosen = useSyncExternalStore(choice.subscribe, choice.chosen, choice.chosen);
  /** The draft the choice was opened for: 'new' for a draft the API does not have yet. */
  const opened = useRef<string | null>(null);
  /** The API's set this tab opened with, to notice another tab changing it. */
  const openedWith = useRef<readonly string[] | null>(null);
  const ready = social.status === 'ready';
  const { phase, exists, id, socialAccountIds } = draft;
  /** True when this screen began as a new post: its first save may land before the accounts are read. */
  const startedNew = useRef<boolean | null>(null);
  if (startedNew.current === null && phase === 'ready') startedNew.current = !exists;
  useEffect(() => {
    if (!ready || phase !== 'ready') return;
    if (exists && (!id || socialAccountIds === null)) return;
    const key = exists ? id! : 'new';
    const last = () => readLastSet(browserStorage(), owner);
    if (opened.current === key) {
      // Another tab changed this draft's set, and nothing waits to be sent here: show the API's set.
      if (exists && socialAccountIds && openedWith.current && !sameIds(openedWith.current, socialAccountIds) && !choice.unsent()) {
        openedWith.current = socialAccountIds;
        choice.open({ draftId: id, saved: socialAccountIds, last: last(), accounts: social.accounts });
      }
      return;
    }
    // A new post that just got its id keeps the chips as they are: the set shown is sent once the API has the draft.
    // Also when its first save landed before the accounts were read: it still starts as a new post.
    if ((opened.current === 'new' || (opened.current === null && startedNew.current)) && exists && id) {
      if (opened.current === null) choice.open({ draftId: null, saved: null, last: last(), accounts: social.accounts });
      opened.current = id;
      openedWith.current = socialAccountIds;
      choice.saved(id, socialAccountIds ?? []);
      return;
    }
    opened.current = key;
    openedWith.current = exists ? socialAccountIds : null;
    choice.open({ draftId: exists ? id : null, saved: exists ? socialAccountIds : null, last: last(), accounts: social.accounts });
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
