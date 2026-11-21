import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CardFallback } from '@/components/sign-in/card-fallback';
import { CheckEmailScreen } from '@/components/sign-in/screens';

export const metadata: Metadata = { title: 'Confirm your email' };

export default function Page() {
  // The screen reads the address (where to go next, a link's token), which is only known in the browser.
  return (
    <Suspense fallback={<CardFallback />}>
      <CheckEmailScreen />
    </Suspense>
  );
}
