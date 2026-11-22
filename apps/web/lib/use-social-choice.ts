'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { useCallback, useState } from 'react';
import { browserStorage } from './kept-text';
import { readChoice, writeChoice } from './social-account-choice';
import { chosenAccount, connectedOf } from './social-accounts';
import { useSocialAccounts, type SocialAccountsState } from './social-accounts-store';

/**
 * The social accounts in memory, with the one a new post goes to: the account remembered in this browser for
 * the Builtiz account `owner` while it is still connected, else the oldest connected one, else none.
 */
export function useSocialChoice(owner: string | null): {
  social: SocialAccountsState;
  connected: SocialAccount[];
  chosen: SocialAccount | null;
  remembered: string | null;
  /** The person chose an account for new posts: it is remembered for `owner` in this browser. */
  choose(id: string): void;
} {
  const social = useSocialAccounts();
  const [remembered, setRemembered] = useState(() => readChoice(browserStorage(), owner));
  const choose = useCallback(
    (id: string) => {
      writeChoice(browserStorage(), owner, id);
      setRemembered(id);
    },
    [owner],
  );
  return { social, connected: connectedOf(social.accounts), chosen: chosenAccount(social.accounts, remembered), remembered, choose };
}
