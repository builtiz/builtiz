'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { bannerFor } from '../lib/social-accounts';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { Notice } from './notice';

/**
 * On every screen inside the app, while a social account needs reconnecting: what stopped, that its posts are on
 * hold, and one button. It reads the social accounts in memory (lib/social-accounts-store.ts), which are read
 * once per session, so it costs no request per screen. Its words are plain code (lib/social-accounts.ts `bannerFor`).
 */
export function ReconnectBanner() {
  const banner = bannerFor(useSocialAccounts().accounts);
  if (!banner) return null;
  return (
    <Notice
      role="status"
      actions={
        <Button variant="outline" size="sm" asChild className="pointer-coarse:h-11">
          <Link href={banner.href}>{banner.button}</Link>
        </Button>
      }
    >
      {banner.words}
    </Notice>
  );
}
