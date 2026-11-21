'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { theSession, useSession } from '@/lib/session-store';
import { signIn } from '@/lib/sign-in-api';
import { NOT_KEPT, signInProblem, UNREACHABLE } from '@/lib/sign-in-words';
import { CardMessage, Field, MainButton, NetworkButtons, PasswordInput, quietLink, useSignInOptions } from './pieces';

/**
 * Shown over the screen when a person's sign-in ended while they were working. The screen behind it, and any
 * text not saved yet, stay exactly as they are, and stay readable. It cannot be closed without signing in or
 * signing out, so nobody keeps typing into a draft that cannot be saved.
 *
 * What it promises follows what is true: text is "kept in this browser" only when the browser can keep it. When
 * it cannot, the text lives only on this screen, so the networks' buttons, which leave the page, are not offered.
 * Signing out deletes text that is not saved, which cannot be undone, so it names those drafts and asks first;
 * with nothing unsaved it signs out at once.
 */
export function SignInAgainDialog() {
  const { me } = useSession();
  const options = useSignInOptions();
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  /** The drafts signing out would delete, read when "Sign out" is pressed. `null` while not asking. */
  const [leaving, setLeaving] = useState<string[] | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const email = me?.user.email ?? '';
  const session = theSession();
  const unsaved = session.hasUnsaved();
  const keepsText = session.keepsText();

  const asking = leaving !== null;
  // The cursor follows the step: the question's safe answer when asking, the password field otherwise.
  useEffect(() => {
    (asking ? keep.current : password.current)?.focus();
  }, [asking]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const typed = String(new FormData(form).get('password') ?? '');
    if (!typed) return setProblem('Enter your password.');
    setWaiting(true);
    setProblem(null);
    const outcome = await signIn(email, typed);
    if (outcome.kind === 'ok') {
      // Signing in again sends whatever was held. The dialog closes when the session says signed in.
      const learned = await theSession().signedIn();
      if (learned === 'signed_in') return;
      setWaiting(false);
      return setProblem(learned === 'nobody' ? NOT_KEPT : UNREACHABLE);
    }
    setWaiting(false);
    setProblem(signInProblem(outcome) ?? "That email and password don't match.");
    if (password.current) {
      password.current.value = '';
      password.current.focus();
    }
  };

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    const result = await theSession().signOut({ deleteUnsaved: true });
    // Signed out: the gate loads the sign-in screen as a fresh page.
    if (result === 'failed') {
      setSigningOut(false);
      setLeaving(null);
      setProblem(UNREACHABLE);
    }
  };

  const description = !unsaved
    ? 'You are signed out. Sign in as '
    : keepsText
      ? 'You are signed out. Your text is kept in this browser. Sign in as '
      : 'You are signed out. Your text is only on this screen. Sign in with your password as ';

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        className="gap-4"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          password.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-title font-bold">{unsaved ? 'Sign in again to save' : 'Sign in again'}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">
            {description}
            <strong className="font-semibold break-all text-foreground">{email}</strong>
            {unsaved ? ' to save it.' : ' to go on.'}
          </DialogDescription>
        </DialogHeader>
        {leaving ? (
          <>
            <div role="alert" className="flex flex-col gap-2 text-body text-ink-secondary">
              <p>{"Sign out and delete the text that is not saved? You can't undo this."}</p>
              {leaving.length > 0 ? <p className="text-foreground">Not saved yet: {leaving.join(', ')}</p> : null}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button ref={keep} variant="secondary" onClick={() => setLeaving(null)}>
                Keep text
              </Button>
              <Button variant="destructive" aria-disabled={signingOut || undefined} onClick={() => void signOut()}>
                {signingOut ? 'Signing out…' : 'Sign out and delete'}
              </Button>
            </div>
          </>
        ) : (
          <>
            {options && keepsText ? (
              <NetworkButtons networks={options.networks} comeBackTo={typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`} onProblem={setProblem} />
            ) : null}
            <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
              {/* For password managers: the saved sign-in is found by this email. */}
              <input type="email" name="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
              <Field
                label="Password"
                aside={
                  options?.email ? (
                    // In a new tab, so the text on this screen stays where it is.
                    <Link href="/forgot-password" target="_blank" className={quietLink} data-slot="quiet-link">
                      Forgot password?
                    </Link>
                  ) : null
                }
              >
                {(field) => <PasswordInput {...field} ref={password} name="password" autoComplete="current-password" required />}
              </Field>
              {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
              <MainButton waiting={waiting} waitingWords="Signing in…">
                Sign in
              </MainButton>
            </form>
            <p className="text-center text-body text-ink-secondary">
              Not you?{' '}
              <button type="button" className={quietLink} data-slot="quiet-link" onClick={() => {
                  // Asked now, not when the dialog opened: another tab may have kept text since.
                  if (theSession().hasUnsaved()) setLeaving(theSession().unsavedTitles());
                  else void signOut();
                }}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
