import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ConnectionNextStep } from '@/components/connection-next-step';
import { SocialAccountsScreen } from '@/components/social-accounts';

export const metadata: Metadata = { title: 'Social accounts' };

export default function SocialAccounts() {
  // The address can ask for the connect form (`?connect=1`, `?reconnect=<id>`), and is known only in the browser.
  return (
    <Suspense>
      <ConnectionNextStep />
      <SocialAccountsScreen />
      {process.env.BUILTIZ_SITE_URL && (
        <p className="mt-4 text-lead">
          <a className="font-semibold underline underline-offset-4" href={`${process.env.BUILTIZ_SITE_URL}/tools/social-media-bio-generator`}>
            Write bios and crop pictures with the free Profile Kit
          </a>
        </p>
      )}
    </Suspense>
  );
}
