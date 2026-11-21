import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignInScreen } from '@/components/sign-in/screens';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  // The screen reads the address (where to go next, a link's token), which is only known in the browser.
  return (
    <Suspense>
      <SignInScreen />
    </Suspense>
  );
}
