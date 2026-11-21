'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { tellWhenRefused } from '@/lib/drafts-api';
import { theSession, useSession } from '@/lib/session-store';
import { SignInAgainDialog } from './sign-in/sign-in-again';

/**
 * Stands in front of every place in the app. Nobody sees a place before Builtiz knows who they are: a person
 * who is not signed in goes to the sign-in screen and comes back to the place they asked for. A person whose
 * sign-in ended while working stays where they are, with their text, and signs in again in a dialog.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const { status } = useSession();

  useEffect(() => {
    // Any call the API refuses for not being signed in is told to the session, which decides what it means.
    tellWhenRefused(() => theSession().refused());
    void theSession().check();
  }, []);

  useEffect(() => {
    if (status === 'signed_out') router.replace(path === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(path)}`);
  }, [status, router, path]);

  if (status === 'signed_in' || status === 'ended') {
    return (
      <>
        {children}
        {status === 'ended' ? <SignInAgainDialog /> : null}
      </>
    );
  }
  if (status === 'unreachable') {
    return (
      <main id="main" className="flex min-h-dvh items-center justify-center p-4">
        <Section className="w-full max-w-card">
          <EmptyState
            role="alert"
            title="Builtiz did not answer"
            action={
              <Button size="lg" onClick={() => void theSession().check()}>
                Try again
              </Button>
            }
          >
            Nothing was changed. Try again in 1 minute.
          </EmptyState>
        </Section>
      </main>
    );
  }
  // Not known yet, or on the way to the sign-in screen: the canvas, and nothing of anyone's.
  return <main id="main" aria-busy="true" className="min-h-dvh" />;
}
