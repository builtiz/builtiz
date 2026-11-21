import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NewPasswordScreen } from '@/components/sign-in/screens';

export const metadata: Metadata = { title: 'New password' };

export default function Page() {
  // The screen reads the address (where to go next, a link's token), which is only known in the browser.
  return (
    <Suspense>
      <NewPasswordScreen />
    </Suspense>
  );
}
