import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SocialAccountsScreen } from '@/components/social-accounts';

export const metadata: Metadata = { title: 'Social accounts' };

export default function SocialAccounts() {
  // The address can ask for the connect form (`?connect=1`, `?reconnect=<id>`), and is known only in the browser.
  return (
    <Suspense>
      <SocialAccountsScreen />
    </Suspense>
  );
}
