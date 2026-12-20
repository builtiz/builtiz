'use client';

import type { SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { askName } from '../lib/account-name';
import { refreshCalendar } from '../lib/calendar-store';
import { newTimesButton } from '../lib/missed-posts';
import { connectedBackWords, readReturn, refusedBackWords, returnPathOf } from '../lib/network-sign-in';
import { goToNetworkSignIn } from '../lib/network-sign-in-go';
import { refreshPostLists } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import { loadSocialAccounts, socialAccountsRead } from '../lib/social-accounts-store';
import { giveNewTimesNow } from '../lib/social-post-actions';
import { useTimeZone } from '../lib/time-zone';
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
    if (returned.kind === 'refused') {
      const words = refusedBackWords(returned.network, returned.problem);
      if (words.tryAgain) {
        say(words.words, { tone: 'failed', duration: NEW_TIMES_MS, action: { label: 'Try again', onClick: () => void goToNetworkSignIn(returned.network as SocialNetwork, null) } });
      } else failureToast(words.words);
      return;
    }
    const owner = theSession().account();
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
