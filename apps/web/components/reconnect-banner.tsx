'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { bannerFor, bannerShownAt, openConnectForm } from '../lib/connect-form';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { Notice } from './notice';

/**
 * On every screen inside the app, while a social account needs reconnecting: what stopped, that its posts are on
 * hold, and one button. "Reconnect" opens the form over the place the person is in, so they stay on their post.
 * It is not shown on the Social accounts screen, whose rows already say it and carry the button. It reads the
 * social accounts in memory (lib/social-accounts-store.ts), which are read once per session, so it costs no
 * request per screen. Its words and rules are plain code (lib/connect-form.ts).
 */
export function ReconnectBanner() {
  const path = usePathname();
  const banner = bannerFor(useSocialAccounts().accounts);
  if (!banner || !bannerShownAt(path)) return null;
  return (
    <Notice
      role="status"
      actions={
        banner.href ? (
          <Button variant="outline" size="sm" asChild className="pointer-coarse:h-11">
            <Link href={banner.href}>{banner.button}</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => openConnectForm(banner.accountId)}>
            {banner.button}
          </Button>
        )
      }
    >
      {banner.words}
    </Notice>
  );
}
