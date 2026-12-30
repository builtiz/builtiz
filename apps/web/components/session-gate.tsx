'use client';

import { browserStorage } from '@/lib/kept-text';
import { forgetSignUpPlace } from '@/lib/sign-up-place';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { forgetOpenedDrafts } from '@/lib/draft-saver';
import { keptUploadsUnderWay, stopKeptUploads } from '@/lib/kept-uploads';
import { resetDraftsStore } from '@/lib/drafts-store';
import { resetCalendarStore } from '@/lib/calendar-store';
import { clearUndoOffers } from '@/lib/undo-offers';
import { forgetPlaces } from '@/lib/last-place';
import { tabStorage } from '@/lib/use-last-place';
import { resetPostsStore } from '@/lib/posts-store';
import { resetSocialAccountsStore } from '@/lib/social-accounts-store';
import { resetSavedChoicesStore } from '@/lib/saved-choices-store';
import { linkCards } from '@/lib/link-card';
import { forgetZone } from '@/lib/time-zone';
import { tellWhenRefused } from '@/lib/refused';
import { theSession, useSession, whenCountingUploads, whenForgettingDrafts } from '@/lib/session-store';

// Shown only when a sign-in ends while working, so it loads then, not with every page.
// It is fetched once the page is idle, so a deploy between page load and a sign-in ending cannot leave it missing.
const loadDialog = () => import('./sign-in/sign-in-again');
const SignInAgainDialog = dynamic(() => loadDialog().then((piece) => piece.SignInAgainDialog), {
  ssr: false,
  // Until it is there, nothing behind it can be typed in, by mouse or keyboard.
  loading: () => <DialogLoading />,
});

function DialogLoading() {
  useEffect(() => {
    const main = document.querySelector('main');
    if (main) main.inert = true;
    return () => {
      if (main) main.inert = false;
    };
  }, []);
  return (
    <div role="status" className="fixed inset-0 z-50 bg-black/10">
      <span className="sr-only">Loading…</span>
    </div>
  );
}

// What this tab holds of an account: the list of drafts, the lists of posts, the Calendar's posts, its social accounts, its saved choices and link cards, its time zone, the drafts opened before, and any message about one of
// them ("Draft deleted. Undo" would otherwise stay on screen for the next person).
// Signing out asks first while a file is still uploading, as closing the tab does.
whenCountingUploads(keptUploadsUnderWay);

whenForgettingDrafts(() => {
  resetDraftsStore();
  resetPostsStore();
  resetCalendarStore();
  resetSocialAccountsStore();
  resetSavedChoicesStore();
  linkCards.forget();
  clearUndoOffers();
  forgetPlaces(tabStorage());
  forgetZone();
  forgetOpenedDrafts();
  stopKeptUploads();
  toast.dismiss();
});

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

  // Signed in and in the app: the email and place kept for a sign-up on this browser have done their work, whichever
  // way the person signed in (the privacy page says they go at sign-in).
  useEffect(() => {
    if (status === 'signed_in') forgetSignUpPlace(browserStorage());
  }, [status]);

  useEffect(() => {
    // Any call the API refuses for not being signed in is told to the session, which decides what it means.
    tellWhenRefused(() => theSession().refused());
    void theSession().check();
    // A page brought back by the browser's back button is as it was left. Who is signed in is asked again.
    const again = (event: PageTransitionEvent) => {
      if (event.persisted) void theSession().check();
    };
    // Returning to a tab: sign-in may have ended or the person may have confirmed account deletion elsewhere.
    const back = () => {
      const status = theSession().state().status;
      if (document.visibilityState === 'visible' && (status === 'signed_in' || status === 'ended')) void theSession().check();
    };
    window.addEventListener('pageshow', again);
    document.addEventListener('visibilitychange', back);
    // A preload that fails is tried again when the dialog is needed.
    const idle = window.setTimeout(() => void loadDialog().catch(() => undefined), 2_000);
    return () => {
      window.removeEventListener('pageshow', again);
      document.removeEventListener('visibilitychange', back);
      window.clearTimeout(idle);
    };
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
              <Button size="lg" variant="secondary" onClick={() => void theSession().check()}>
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
