'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { askName } from '../lib/account-name';
import { refreshCalendar } from '../lib/calendar-store';
import { newTimesButton } from '../lib/missed-posts';
import { connectedBackWords, connectionChangedDuringSignIn, readReturn, refusedBackWords, refusedReturnAction, returnPathOf, returnRepairAccount } from '../lib/network-sign-in';
import { goToNetworkSignIn } from '../lib/network-sign-in-go';
import { refreshPostLists } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import { shownName } from '../lib/shown-name';
import { listSocialAccounts } from '../lib/social-accounts-api';
import { loadSocialAccounts, socialAccountsRead } from '../lib/social-accounts-store';
import { giveNewTimesNow } from '../lib/social-post-actions';
import { useTimeZone } from '../lib/time-zone';
import { SOCIAL_ACCOUNTS } from '../lib/social-accounts';
import { socialAccountAccessHref } from '../lib/social-account-access';
import { failureToast, say } from '../lib/toasts';

/** How long the message about posts that need a new time stays: long enough to read and to press its button. */
const NEW_TIMES_MS = 30_000;

/**
 * When the person comes back from a network's own sign-in page (LinkedIn), the address says what happened
 * (lib/network-sign-in.ts `readReturn`). This says it once, as a message, reads the social accounts again, and
 * puts the address back to the page's own, so a reload or Back never says it twice. It sits in the frame of every
 * screen: the person comes back to the place they left from.
 */
export function NetworkReturn() {
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const zone = useTimeZone().shown;
  const said = useRef<string | null>(null);
  const search = params.toString();

  useEffect(() => {
    const returned = readReturn(search);
    if (!returned || said.current === search) return;
    said.current = search;
    router.replace(returnPathOf({ pathname: path, search: `?${search}` }), { scroll: false });
    const session = theSession();
    const owner = session.account();
    if (returned.kind === 'refused') {
      const action = refusedReturnAction(returned);
      const detail = refusedBackWords(returned.network, returned.problem, action === 'account').words;
      const words = action === 'accounts' && returned.problem !== 'took_too_long' && !connectionChangedDuringSignIn(returned.problem)
        ? `Builtiz couldn't finish signing in to ${RULES[returned.network].name}. Nothing was connected. Check Social accounts before trying again.`
        : detail;
      const current = () => said.current === search && session.state().status === 'signed_in' && session.stillSignedInAs(owner);
      const showRecovery = (account?: SocialAccount) => {
        if (!current()) return;
        const accountId = account?.id;
        const message = account && returned.problem === 'posting_not_allowed'
          ? `Couldn't reconnect ${shownName(account)}. ${RULES[returned.network].name} didn't grant posting access.`
          : words;
        say(message, {
          tone: 'failed', duration: NEW_TIMES_MS,
          action: {
            label: accountId ? 'View permissions' : 'View social accounts',
            onClick: () => {
              if (!current()) return;
              router.push(accountId ? socialAccountAccessHref(accountId) : SOCIAL_ACCOUNTS);
            },
          },
        });
      };
      if (action === 'account' && owner && current()) {
        void listSocialAccounts(owner).then(
          ({ accounts }) => showRecovery(returnRepairAccount(returned, accounts)),
          () => showRecovery(),
        );
      } else if (action === 'accounts' || action === 'account') {
        showRecovery();
      } else if (action === 'retry') {
        say(words, { tone: 'failed', duration: NEW_TIMES_MS, action: {
          label: 'Try again', onClick: () => { if (current()) void goToNetworkSignIn(returned.network, null); },
        } });
      } else failureToast(words);
      return;
    }
    loadSocialAccounts(true);
    refreshPostLists();
    refreshCalendar();
    void socialAccountsRead().then((state) => {
      const account = state?.accounts.find((row) => row.id === returned.accountId);
      // Connected, but the list could not be read just now: say so plainly, without who and until when.
      if (!account) return say(`${RULES[returned.network].name} connected.`, { tone: 'worked', duration: NEW_TIMES_MS });
      const words = connectedBackWords(account, returned, zone, Date.now());
      // A channel the network does not name (Discord) is named now, once: a reconnect keeps the name it had.
      if (!account.name) askName(account, true);
      say(
        words.words,
        // The only confirmation of the connection, said as the page loads and the address is cleaned at once: it stays as
        // long as the one with new times (30 s), and its clock stops while the pointer or the keyboard is on it.
        words.newTimes ? { tone: 'worked', duration: NEW_TIMES_MS, action: { label: newTimesButton(returned.stillOnHold), onClick: () => void giveNewTimesNow(owner, zone, { accountId: account.id }) } } : {
          tone: 'worked',
          duration: NEW_TIMES_MS,
          action: { label: 'View permissions', onClick: () => {
            if (theSession().stillSignedInAs(owner)) router.push(socialAccountAccessHref(account.id));
          } },
        },
      );
    });
    // Only when the address changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  return null;
}
