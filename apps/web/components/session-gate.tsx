'use client';

import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { tellWhenRefused } from '@/lib/refused';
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
  const { status, me } = useSession();
  const wasSignedIn = useRef(false);

  useEffect(() => {
    // Any call the API refuses for not being signed in is told to the session, which decides what it means.
    tellWhenRefused(() => theSession().refused());
    void theSession().check();
    // A page brought back by the browser's back button is as it was left. Who is signed in is asked again.
    const again = (event: PageTransitionEvent) => {
      if (event.persisted) void theSession().check();
    };
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, []);

  useEffect(() => {
    if (status === 'signed_in' || status === 'ended') wasSignedIn.current = true;
    if (status !== 'signed_out') return;
    // After a sign-out the sign-in screen is loaded as a fresh page, so nothing of the last person is left in
    // this tab: no draft in memory, no toast, no place to come back to that was theirs.
    if (wasSignedIn.current) return void window.location.replace('/sign-in');
    // Back to the same place afterwards, search words included.
    const here = `${path}${window.location.search}`;
    router.replace(here === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(here)}`);
  }, [status, router, path]);

  if (status === 'signed_in' || status === 'ended') {
    return (
      <>
        {/* Everything on screen belongs to one account. If another person signs in here, it is all built again
            from nothing, so nothing of the last person stays on screen. */}
        <Fragment key={me?.accountId}>{children}</Fragment>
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
