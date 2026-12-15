import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CardFallback } from '@/components/sign-in/card-fallback';
import { SignInScreen } from '@/components/sign-in/screens';
import { SitePages } from '@/components/sign-in/site-pages';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  // The screen reads the address (where to go next, a link's token), which is only known in the browser.
  return (
    <>
      <Suspense fallback={<CardFallback />}>
        <SignInScreen />
      </Suspense>
      <SitePages />
    </>
  );
}
