'use client';

import { useCallback, useState } from 'react';
import { browserStorage } from './kept-text';
import { readChoices, rememberChoice, type Choices } from './social-account-choice';
import { useSocialAccounts, type SocialAccountsState } from './social-accounts-store';

/**
 * The social accounts in memory, with what the Builtiz account `owner` chose in this browser: the account chosen
 * last and the one chosen for each draft (lib/social-account-choice.ts). Which account a draft shows and is sent
 * to is plain code (lib/social-accounts.ts `placeFor`).
 */
export function useSocialChoice(owner: string | null): {
  social: SocialAccountsState;
  choices: Choices;
  /** The person chose an account in a draft's chip: it is the last choice, and the draft's own once it has an id. */
  choose(socialAccountId: string, draftId: string | null): void;
} {
  const social = useSocialAccounts();
  const [choices, setChoices] = useState(() => readChoices(browserStorage(), owner));
  const choose = useCallback(
    (socialAccountId: string, draftId: string | null) => {
      setChoices((known) => {
        // Already kept: nothing to write, and the screen is not drawn again.
        if (known.last === socialAccountId && (!draftId || known.drafts[draftId] === socialAccountId)) return known;
        return rememberChoice(browserStorage(), owner, socialAccountId, draftId, known);
      });
    },
    [owner],
  );
  return { social, choices, choose };
}
