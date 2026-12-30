'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { bannerFor, bannerShownAt, openConnectForm } from '../lib/connect-form';
import { endsSoonBanner, leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { useSession } from '../lib/session-store';
import { useTimeZone } from '../lib/time-zone';
import { Notice } from './notice';

/**
 * On every screen inside the app, while a social account needs reconnecting: what stopped, that its posts are on
 * hold, and one button. "Reconnect" opens the form over the place the person is in, so they stay on their post;
 * for LinkedIn it goes to LinkedIn's own page and comes back to the same place. Also from 7 days before a
 * sign-in ends (LinkedIn's 60 days), so the person can reconnect before anything waits. It is not shown on the
 * Social accounts screen, whose rows already say it and carry the button. It reads the social accounts in memory
 * (lib/social-accounts-store.ts), read once per session, so it costs no request per screen. Its words and rules
 * are plain code (lib/connect-form.ts, lib/network-sign-in.ts).
 */
export function ReconnectBanner() {
  const path = usePathname();
  const { me } = useSession();
  const { accounts } = useSocialAccounts();
  const zone = useTimeZone().shown;
  const leaving = useLeaving();
  if (me?.deletionPending || !bannerShownAt(path)) return null;
  const banner = bannerFor(accounts);
  const soon = banner ? null : endsSoonBanner(accounts, zone, Date.now());
  if (!banner && !soon) return null;
  const words = banner?.words ?? soon!.words;
  const accountId = banner ? banner.accountId : soon!.accountId;
  const network = accounts.find((account) => account.id === accountId)?.network;
  const going = leaving && network !== undefined && signsInOnItsPage(network);
  return (
    <Notice
      // Days before anything stops, a quiet note that is not read out on every screen; once posts wait, a status.
      role={banner ? 'status' : null}
      tone={banner ? 'needs-you' : 'note'}
      actions={
        banner?.href ? (
          <Button variant="outline" size="sm" asChild className="pointer-coarse:h-11">
            <Link href={banner.href}>{banner.button}</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" aria-disabled={going || undefined} onClick={() => openConnectForm(accountId)}>
            {going && network ? leavingWords(network) : 'Reconnect'}
          </Button>
        )
      }
    >
      {words}
    </Notice>
  );
}
