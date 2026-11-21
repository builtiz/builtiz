'use client';

import { useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { theSession, useSession } from '@/lib/session-store';
import { signIn } from '@/lib/sign-in-api';
import { signInProblem } from '@/lib/sign-in-words';
import { CardMessage, Field, MainButton, NetworkButtons, PasswordInput, quietLink, useSignInOptions } from './pieces';

/**
 * Shown over the screen when a person's sign-in ended while they were working. The screen behind it, and any
 * text not saved yet, stay exactly as they are. It cannot be closed without signing in or signing out, so
 * nobody keeps typing into a draft that cannot be saved.
 */
export function SignInAgainDialog() {
  const { me } = useSession();
  const options = useSignInOptions();
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const email = me?.user.email ?? '';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get('password') ?? '');
    if (!password) return setProblem('Enter your password.');
    setWaiting(true);
    setProblem(null);
    const outcome = await signIn(email, password);
    if (outcome.kind === 'ok') {
      // Signing in again sends whatever was held. The dialog closes when the session says signed in.
      await theSession().signedIn();
      return;
    }
    setWaiting(false);
    setProblem(signInProblem(outcome) ?? "That email and password don't match.");
    const field = form.elements.namedItem('password');
    if (field instanceof HTMLInputElement) {
      field.value = '';
      field.focus();
    }
  };

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="max-w-card gap-4" onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="text-title font-bold">Sign in again to save your text</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">
            You are signed out. Your text is kept in this browser. Sign in as <strong className="font-semibold break-all text-foreground">{email}</strong> to save it.
          </DialogDescription>
        </DialogHeader>
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        {options ? <NetworkButtons networks={options.networks} comeBackTo={typeof window === 'undefined' ? '/' : window.location.pathname} onProblem={setProblem} /> : null}
        <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
          <Field label="Password">{(id) => <PasswordInput id={id} name="password" autoComplete="current-password" data-first-field required />}</Field>
          <MainButton waiting={waiting} waitingWords="Signing in…">
            Sign in
          </MainButton>
        </form>
        <p className="text-center text-body text-ink-secondary">
          Not you?{' '}
          <button type="button" className={quietLink} onClick={() => void theSession().signOut({ deleteUnsaved: true })}>
            Sign out and delete the text
          </button>
        </p>
      </DialogContent>
    </Dialog>
  );
}
