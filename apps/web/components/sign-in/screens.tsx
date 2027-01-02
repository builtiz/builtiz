'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { emailListOpen } from '@/lib/site-pages';
import { legalLinks, type LegalLinks } from '@/lib/legal-links';
import { browserStorage } from '@/lib/kept-text';
import { nextPlace } from '@/lib/next-place';
import { theSession, useSession } from '@/lib/session-store';
import { CONTACT_EMAIL } from '@/lib/site-claims';
import { createAccount, enterSetupCode, finishSignUp, peekSignUp, requestReset, saveNewPassword, signIn, startSignUp } from '@/lib/sign-in-api';
import { signUpLinkProblem } from '@/lib/sign-up-link-problem';
import { keepSignUpPlace, networkComeBack, placeAfterSignIn, renewSignUpPlace, signUpEmail, withNext } from '@/lib/sign-up-place';
import { afterAccountMade, CANNOT_CREATE, NEVER_CONFIRMED, neverConfirmed, MADE_NOT_KEPT, SIGN_UP_LINK_DEAD, NOT_KEPT, problemOf, returnProblem, signInProblem, SETUP_CODE_GONE, UNREACHABLE } from '@/lib/sign-in-words';
import { CardLoading, CardMessage, Field, MainButton, NetworkButtons, PasswordInput, quietLink, SignInCard, useSignInOptions } from './pieces';

// Leave the sign-in tab and its assistant return path intact.
function LaunchListLink({ primary = false }: { primary?: boolean }) {
  const site = legalLinks();
  if (!site || !emailListOpen()) return null;
  const link = (
    <a href={`${site.pricing}#${EARLY_ACCESS_ID}`} target="_blank" rel="noreferrer" className={primary ? undefined : quietLink}>
      Email me at launch<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
  return primary ? (
    <Button asChild className="min-h-11 w-full">{link}</Button>
  ) : (
    <p className="text-center text-body text-ink-secondary">New accounts aren’t open yet. {link}</p>
  );
}

const PASSWORD_MIN = 10;
const PASSWORD_MAX = 128;
const TOO_SHORT = 'A password needs at least 10 characters.';

/**
 * Someone already signed in has no use for these screens: they go to where they were heading, and the place kept for a
 * sign-up is forgotten. Off while Sign in's own press is sending, which chooses the place itself (`placeAfterSignIn`).
 * On the screen the email link opens (`fromLink`), the place kept for the email now signed in is used: after the
 * password is chosen, back from a network sign-in, or the link opened where its person is signed in already.
 */
function useLeaveWhenSignedIn(to: string, active = true, fromLink = false): void {
  const router = useRouter();
  const { status, me } = useSession();
  const email = me?.user.email ?? null;
  // Chosen once: reading the record removes it, so a second run (a session read again, React's double run in
  // development) would otherwise find nothing and send the person to Write over their place.
  const chosen = useRef<string | null>(null);
  useEffect(() => {
    void theSession().check();
    // Reading the record removes it once it is past its day, so an email never stays longer on this browser.
    signUpEmail(browserStorage(), Date.now());
  }, []);
  useEffect(() => {
    if (!active || status !== 'signed_in') return;
    // With no email (a network that gave none), no kept place can be this person's: the address's place, record forgotten.
    chosen.current ??= placeAfterSignIn(browserStorage(), email ?? '', to, { fromLink: fromLink && Boolean(email) }, Date.now());
    router.replace(chosen.current);
  }, [status, email, router, to, active, fromLink]);
}

export function SignInScreen() {
  const router = useRouter();
  const query = useSearchParams();
  const next = nextPlace(query.get('next'));
  const options = useSignInOptions();
  // Only show the provider's error until this form has a result of its own. Options arrive after the first render.
  const [formProblem, setProblem] = useState<string | null>();
  const code = query.get('error');
  const providerProblem = code === 'network_email_unconfirmed' && options?.signUps !== 'open'
    ? "That service didn't confirm your email, so no account was made. If you already have an account, sign in with it."
    : returnProblem(code, { mail: Boolean(options?.email) });
  const problem = formProblem === undefined ? providerProblem : formProblem;
  const [waiting, setWaiting] = useState(false);
  useLeaveWhenSignedIn(next, !waiting);

  useEffect(() => {
    if (options?.signUps === 'set_up') router.replace(withNext('/set-up', next));
  }, [options, router, next]);

  const note =
    problem || query.get('error')
      ? null
      : query.get('reset')
        ? 'Your new password is saved. Sign in with it.'
        : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    if (!email || !password) return setProblem('Enter your email and your password.');
    setWaiting(true);
    setProblem(null);
    const outcome = await signIn(email, password);
    if (outcome.kind === 'ok') {
      const learned = await theSession().signedIn();
      if (learned === 'signed_in') {
        return router.replace(placeAfterSignIn(browserStorage(), email, next, { fromLink: false }, Date.now()));
      }
      // Going on would bounce back here with no word, so it is said here: no answer, or a sign-in not kept.
      setWaiting(false);
      return setProblem(learned === 'nobody' ? NOT_KEPT : UNREACHABLE);
    }
    // An account made before the email link and never finished: its email's owner chooses the password from a new link.
    // A copy not taking new accounts sends Create account's link to nobody, so there the reset link does it, and a new
    // copy needs its set-up code first (lib/sign-in-words.ts, neverConfirmed).
    const neverConfirmedWords = outcome.kind === 'unconfirmed' ? neverConfirmed(options?.signUps) : null;
    if (neverConfirmedWords) {
      setWaiting(false);
      return setProblem(neverConfirmedWords);
    }
    if (outcome.kind === 'unconfirmed') {
      const sent = await startSignUp(email);
      if (sent.kind === 'ok') {
        keepSignUpPlace(browserStorage(), email, next, Date.now());
        return router.push(withNext(`/check-email?email=${encodeURIComponent(email)}`, next));
      }
      // Refused (an email Create account no longer takes, such as one with an apostrophe): the reset still works.
      setWaiting(false);
      return setProblem(problemOf(sent, NEVER_CONFIRMED));
    }
    setWaiting(false);
    setProblem(signInProblem(outcome));
    // A mismatch needs different credentials. For a wait or a connection failure keep what the person typed.
    const field = form.elements.namedItem('password');
    if (field instanceof HTMLInputElement && (outcome.kind === 'wrong' || outcome.kind === 'refused')) {
      field.value = '';
      field.focus();
    }
  };

  return (
    <SignInCard title="Sign in to Builtiz">
      {note ? <CardMessage tone="note">{note}</CardMessage> : null}
      {options === null ? (
        <CardMessage tone="problem">
          Builtiz could not load all sign-in options. Try again if you usually sign in with a connected service.
          <Button type="button" variant="outline" className="mt-2 block min-h-11" onClick={() => window.location.reload()}>Reload sign-in options</Button>
        </CardMessage>
      ) : null}
      {options ? <NetworkButtons networks={options.networks} comeBackTo={next} onProblem={setProblem} /> : null}
      {/* A first sign-in with a network makes an account while sign-ups are open: the same line as Create account. */}
      {options?.signUps === 'open' && options.networks.length > 0 ? <LegalLine /> : null}
      {/* Until it is known what this copy offers, grey shapes stand where the form will be. */}
      {options === undefined ? <CardLoading /> : null}
      <form className={options === undefined ? 'hidden' : 'flex flex-col gap-3.5'} noValidate onSubmit={(event) => void submit(event)}>
        <Field label="Email">{(field) => <Input {...field} name="email" type="email" autoComplete="username" inputMode="email" data-first-field required />}</Field>
        <Field
          label="Password"
          aside={
            options?.email ? (
              <Link href={withNext('/forgot-password', next)} className={quietLink} data-slot="quiet-link">
                Forgot password?
              </Link>
            ) : null
          }
        >
          {(field) => <PasswordInput {...field} name="password" autoComplete="current-password" required />}
        </Field>
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting} waitingWords="Signing in…">
          Sign in
        </MainButton>
      </form>
      {options?.signUps === 'closed' ? <LaunchListLink /> : null}
      {options?.signUps === 'open' ? (
        <p className="text-center text-body text-ink-secondary">
          New to Builtiz?{' '}
          <Link href={withNext('/create-account', next)} className={quietLink} data-slot="quiet-link">
            Create account
          </Link>
        </p>
      ) : null}
    </SignInCard>
  );
}

export function CreateAccountScreen() {
  const router = useRouter();
  // Where the person was going (an AI assistant's Allow screen): carried to Check email and kept for the email's link.
  const next = nextPlace(useSearchParams().get('next'));
  const options = useSignInOptions();
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  useLeaveWhenSignedIn(next);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    if (!/^\S+@\S+\.\S+$/.test(email)) return setProblem('Enter an email address, like name@company.com.');
    // A copy that sends email asks only for the email here: the password is chosen from the emailed link, so only
    // the email's owner ever sets one.
    if (options?.email) {
      setWaiting(true);
      setProblem(null);
      const sent = await startSignUp(email);
      if (sent.kind !== 'ok') {
        setWaiting(false);
        return setProblem(signUpLinkProblem(sent, email));
      }
      keepSignUpPlace(browserStorage(), email, next, Date.now());
      return router.push(withNext(`/check-email?email=${encodeURIComponent(email)}`, next));
    }
    if (password.length < PASSWORD_MIN) return setProblem(TOO_SHORT);
    if (password.length > PASSWORD_MAX) return setProblem('A password can have at most 128 characters.');
    setWaiting(true);
    setProblem(null);
    const created = await createAccount(email, password);
    if (created.kind !== 'ok') {
      setWaiting(false);
      return setProblem(problemOf(created, CANNOT_CREATE));
    }
    // A copy with no email signs in straight away.
    const outcome = await signIn(email, password);
    if (outcome.kind === 'ok') {
      const learned = await theSession().signedIn();
      if (learned === 'signed_in') return router.replace(next);
      setWaiting(false);
      return setProblem(learned === 'nobody' ? MADE_NOT_KEPT : UNREACHABLE);
    }
    setWaiting(false);
    setProblem(afterAccountMade(outcome, options?.signUps));
  };

  if (options === undefined) {
    return (
      <SignInCard title="Create your account">
        <CardLoading />
      </SignInCard>
    );
  }
  if (options === null || options.signUps === 'closed') {
    const launch = legalLinks() && emailListOpen();
    const closed = launch ? 'New accounts aren’t open yet.' : 'Registration is closed.';
    return (
      <SignInCard title={options === null ? 'Create your account' : 'Joining Builtiz'}>
        <CardMessage tone={options === null ? 'problem' : 'note'}>
          {options === null ? UNREACHABLE : closed}
          {launch && options?.email ? ' If you have an invitation, open the link in your email.' : null}
        </CardMessage>
        {options?.signUps === 'closed' ? <LaunchListLink primary /> : null}
        {options === null ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => window.location.reload()}>
            Check again
          </Button>
        ) : null}
        <Link href={withNext('/sign-in', next)} className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      </SignInCard>
    );
  }
  return (
    <SignInCard title={options.signUps === 'set_up' ? 'Create the first account' : 'Create your account'}>
      {problem === SETUP_CODE_GONE && options.signUps === 'set_up' ? (
        <Link href={withNext('/set-up', next)} className={`${quietLink} text-center`} data-slot="quiet-link">
          Enter the set-up code
        </Link>
      ) : null}
      <NetworkButtons networks={options.networks} comeBackTo={next} onProblem={setProblem} />
      <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
        <Field label="Email" hint={options.email ? 'New to Builtiz? Look for a link to choose your password.' : undefined}>
          {(field) => <Input {...field} name="email" type="email" autoComplete={options.email ? 'email' : 'username'} inputMode="email" placeholder="name@company.com" data-first-field required />}
        </Field>
        {options.email ? null : (
          <Field label="Password" hint="At least 10 characters.">
            {(field) => <PasswordInput {...field} name="password" autoComplete="new-password" minLength={PASSWORD_MIN} required />}
          </Field>
        )}
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting} waitingWords={options.email ? 'Checking…' : 'Creating your account…'}>
          {options.email ? 'Continue with email' : 'Create account'}
        </MainButton>
      </form>
      <LegalLine />
      {options.signUps === 'open' ? (
        <p className="text-center text-body text-ink-secondary">
          Have an account?{' '}
          <Link href={withNext('/sign-in', next)} className={quietLink} data-slot="quiet-link">
            Sign in
          </Link>
        </p>
      ) : null}
    </SignInCard>
  );
}

export function CheckEmailScreen() {
  const query = useSearchParams();
  const email = query.get('email') ?? '';
  const next = nextPlace(query.get('next'));
  const options = useSignInOptions();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  const resend = async () => {
    setState('sending');
    setProblem(null);
    const outcome = await startSignUp(email);
    if (outcome.kind === 'ok') renewSignUpPlace(browserStorage(), email, Date.now());
    setState(outcome.kind === 'ok' ? 'sent' : 'idle');
    setProblem(signUpLinkProblem(outcome, email));
  };

  // The API also accepts requests that send no link. A stale tab can outlive open sign-ups.
  if (options === undefined) {
    return (
      <SignInCard title="Check your email">
        <CardLoading />
      </SignInCard>
    );
  }
  if (!options || options.signUps === 'closed' || !options.email) {
    const message = !options
      ? 'Builtiz could not check whether sign-ups are open.'
      : options.signUps === 'closed'
        ? 'Builtiz is not taking new accounts right now.'
        : 'This copy of Builtiz sends no email. Sign in with your password.';
    return (
      <SignInCard title="Sign in">
        <CardMessage tone="problem">{message}</CardMessage>
        {options?.signUps === 'closed' ? <LaunchListLink primary /> : null}
        {options === null ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => window.location.reload()}>
            Check again
          </Button>
        ) : null}
        <Link href={withNext('/sign-in', next)} className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      </SignInCard>
    );
  }

  return (
    <SignInCard title="Check your email">
      {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
      {state === 'sent' ? <CardMessage tone="note">Check your inbox again.</CardMessage> : null}
      <p className="text-body text-ink-secondary">
        Check <strong className="font-semibold break-all text-foreground">{email || 'your inbox'}</strong> for a message from Builtiz. If it includes a link to choose your password, open it within 24 hours.
      </p>
      <p className="text-body text-ink-secondary">The email can take about 1 minute. Look in your spam folder too.</p>
      {options.signUps === 'set_up' || problem === SETUP_CODE_GONE ? (
        <p className="text-body text-ink-secondary">
          {problem === SETUP_CODE_GONE ? null : 'No email after a few minutes? The set-up code may have run out. '}
          <Link href={withNext('/set-up', next)} className={quietLink} data-slot="quiet-link">
            Enter the newest code
          </Link>
        </p>
      ) : null}
      {email ? (
        <Button type="button" variant="secondary" size="lg" className="h-10 w-full" disabled={state === 'sending'} onClick={() => void resend()}>
          {state === 'sending' ? 'Sending…' : 'Resend email'}
        </Button>
      ) : null}
      <p className="flex flex-wrap justify-center gap-x-4 gap-y-1">
        <Link href={withNext('/create-account', next)} className={quietLink} data-slot="quiet-link">
          Use another email
        </Link>
        <Link href={withNext('/sign-in', next)} className={quietLink} data-slot="quiet-link">
          Back to sign in
        </Link>
      </p>
    </SignInCard>
  );
}

export function ForgotPasswordScreen() {
  // Keep the destination on this tab's back link only. The reset email always goes to /new-password.
  const back = withNext('/sign-in', useSearchParams().get('next'));
  const options = useSignInOptions();
  const [sentTo, setSentTo] = useState('');
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const confirmation = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (sent) confirmation.current?.focus();
  }, [sent]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setProblem('Enter an email address, like name@company.com.');
    setWaiting(true);
    setProblem(null);
    const outcome = await requestReset(email);
    setWaiting(false);
    if (outcome.kind === 'ok') {
      setSentTo(email);
      setSent(true);
    } else setProblem(problemOf(outcome, UNREACHABLE));
  };

  if (sent) {
    return (
      <SignInCard key="reset-result" title="Check your email">
        <p className="text-body text-ink-secondary" ref={confirmation} role="status" tabIndex={-1}>
          If <strong className="font-semibold break-all text-foreground">{sentTo}</strong> has a Builtiz account, look for a password reset link. It works once, for 1 hour.
        </p>
        <p className="text-body text-ink-secondary">Check your spam folder and wait a few minutes. If nothing arrives, check the address and try again.</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => setSent(false)}>
          Change email or try again
        </Button>
        {options?.networks.length ? (
          <p className="text-body text-ink-secondary">If you usually sign in with another service, choose it on the sign-in page.</p>
        ) : null}
        <Link href={back} className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
        {legalLinks() ? (
          <p className="text-center text-body text-ink-secondary">
            Still having trouble? <a href={`mailto:${CONTACT_EMAIL}`} className={quietLink}>Contact support</a>
          </p>
        ) : null}
      </SignInCard>
    );
  }
  if (options?.email === false) {
    return (
      <SignInCard title="Reset your password">
        <p className="text-body text-ink-secondary">This copy of Builtiz sends no email, so it cannot send a reset link. Ask the person who runs this copy to reset your password.</p>
        <Link href={back} className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      </SignInCard>
    );
  }
  return (
    <SignInCard key="reset-form" title="Reset your password">
      <p className="text-body text-ink-secondary">Enter your email. We send a link to choose a new password.</p>
      <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
        <Field label="Email">{(field) => <Input {...field} name="email" type="email" autoComplete="username" inputMode="email" defaultValue={sentTo} data-first-field required />}</Field>
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting} waitingWords="Sending…">
          Send reset link
        </MainButton>
      </form>
      <Link href={back} className={`${quietLink} text-center`} data-slot="quiet-link">
        Back to sign in
      </Link>
    </SignInCard>
  );
}

/** A link that cannot be completed still offers a real way forward. */
export function ChoosePasswordLinkRecovery({ kind, privateLink, canSignUp }: {
  kind: 'dead' | 'taken' | 'closed' | 'unreachable' | 'made' | 'uncertain';
  privateLink: boolean;
  canSignUp: boolean;
}) {
  if (kind === 'unreachable') {
    return (
      <SignInCard title="Choose your password">
        <CardMessage tone="problem">Builtiz didn't answer. Reload this page to check the link again.</CardMessage>
        <Button type="button" size="lg" className="min-h-11 w-full" data-first-field onClick={() => window.location.reload()}>
          Reload this page
        </Button>
        <Link href="/sign-in" className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      </SignInCard>
    );
  }
  if (kind === 'taken' || kind === 'made' || kind === 'uncertain') {
    const title = kind === 'uncertain' ? 'Check your account' : kind === 'made' ? 'Your account is made' : 'You already have an account';
    const words = kind === 'uncertain'
      ? "Builtiz didn't confirm your account was created. Try signing in with your new password. If you can't sign in, check the link again."
      : kind === 'made'
        ? 'Sign in with the password you chose. Make sure this browser allows cookies for this site.'
        : 'Sign in with your email, or choose "Forgot password?" on the sign-in page.';
    return (
      <SignInCard title={title}>
        <CardMessage tone="problem">{words}</CardMessage>
        <Button asChild size="lg" className="min-h-11 w-full font-semibold">
          <Link href="/sign-in" data-first-field>Sign in</Link>
        </Button>
        {kind === 'uncertain' ? (
          <Button type="button" variant="secondary" size="lg" className="min-h-11 w-full" onClick={() => window.location.reload()}>
            Reload this page
          </Button>
        ) : null}
      </SignInCard>
    );
  }
  const anotherAccount = kind === 'dead' && canSignUp && !privateLink;
  const title = kind === 'closed'
    ? privateLink ? 'This invitation is unavailable' : 'Registration is closed'
    : 'This link no longer works';
  const words = privateLink
    ? kind === 'closed'
      ? 'This invitation cannot be completed right now. Ask the person who invited you for help.'
      : 'This invitation may have expired or been canceled. It may already have been used. If you chose a password, sign in. Otherwise, ask the person who invited you for help.'
    : kind === 'closed'
      ? 'No account was created. If you already have an account, sign in.'
      : anotherAccount
        ? SIGN_UP_LINK_DEAD
        : 'If you already chose your password, sign in. If you need a new link, contact the person who runs Builtiz.';
  return (
    <SignInCard title={title}>
      <CardMessage tone="problem">{words}</CardMessage>
      <Button asChild size="lg" className="min-h-11 w-full font-semibold">
        {anotherAccount ? <Link href="/create-account" data-first-field>Create account</Link> : <Link href="/sign-in" data-first-field>Sign in</Link>}
      </Button>
      {kind === 'closed' && !privateLink ? <LaunchListLink /> : null}
      {anotherAccount ? (
        <Link href="/sign-in" className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      ) : null}
    </SignInCard>
  );
}

/**
 * The screen Create account's emailed link opens: the inbox's owner chooses the password, typed once, and that makes
 * the account and signs in. The email shown is the one the link was sent to, read from Builtiz, never from this
 * browser. Opening the link changes nothing: only Create account here does.
 */
export function ChoosePasswordScreen() {
  const token = useSearchParams().get('token');
  return <ChoosePasswordLink key={token} token={token} />;
}

function ChoosePasswordLink({ token }: { token: string | null }) {
  const router = useRouter();
  const privateLink = token?.startsWith('private.') === true;
  const options = useSignInOptions();
  const { status, me } = useSession();
  const [link, setLink] = useState<{ kind: 'reading' } | { kind: 'ok'; email: string } | { kind: 'dead' } | { kind: 'unreachable' } | { kind: 'taken' } | { kind: 'closed' } | { kind: 'made' } | { kind: 'uncertain' }>(token ? { kind: 'reading' } : { kind: 'dead' });
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [made, setMade] = useState(false);
  // On a new copy whose set-up code this browser does not hold (the link opened on a phone): asked for here.
  const [askCode, setAskCode] = useState(false);
  // Signed in as someone else: this link is not theirs, so the screen says so and stays.
  const someoneElse = status === 'signed_in' && link.kind === 'ok' && me?.user.email.toLowerCase() !== link.email.toLowerCase();
  // Signed in here (the password just chosen, back from a network, or the link opened where its person is signed in
  // already): on to where they were going, kept on this browser for that email.
  useLeaveWhenSignedIn('/', !waiting && link.kind !== 'reading' && !someoneElse, true);

  useEffect(() => {
    if (!token) return;
    let gone = false;
    void peekSignUp(token).then((read) => {
      if (!gone) setLink(read);
    });
    return () => {
      gone = true;
    };
  }, [token]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (link.kind !== 'ok' || !token) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    if (password.length < PASSWORD_MIN) return setProblem(TOO_SHORT);
    if (password.length > PASSWORD_MAX) return setProblem('A password can have at most 128 characters.');
    const code = String(data.get('code') ?? '').trim();
    if (askCode && !code) return setProblem('Enter the code from the log.');
    setWaiting(true);
    setProblem(null);
    if (askCode) {
      const entered = await enterSetupCode(code);
      if (entered.kind !== 'ok') {
        setWaiting(false);
        return setProblem(problemOf(entered, "That code doesn't match the one in the log."));
      }
    }
    const outcome = await finishSignUp(token, password);
    if (outcome.kind === 'ok') {
      setMade(true);
      const learned = await theSession().signedIn();
      if (learned === 'signed_in') return router.replace(placeAfterSignIn(browserStorage(), link.email, '/', { fromLink: true }, Date.now()));
      setWaiting(false);
      setMade(false);
      return setLink({ kind: 'made' });
    }
    setWaiting(false);
    // A lost reply can follow a successful signup. Check the account before offering the one-use link again.
    if (outcome.kind === 'unreachable') return setLink({ kind: 'uncertain' });
    if (outcome.kind === 'dead' || outcome.kind === 'taken' || outcome.kind === 'closed') return setLink({ kind: outcome.kind });
    if (outcome.kind === 'needs_code') {
      if (privateLink) return setLink({ kind: 'closed' });
      if (!askCode) return setAskCode(true);
      return setProblem(SETUP_CODE_GONE);
    }
    setProblem(problemOf(outcome, TOO_SHORT));
  };

  if (someoneElse && link.kind === 'ok') {
    return (
      <SignInCard title="This link is for another account">
        <p className="text-body text-ink-secondary">
          You are signed in as <strong className="font-semibold break-all text-foreground">{me?.user.email}</strong>. This link is for{' '}
          <strong className="font-semibold break-all text-foreground">{link.email}</strong>. Sign out, then open the link again.
        </p>
        <Button asChild size="lg" className="h-10 w-full font-semibold">
          <Link href="/">Go to Builtiz</Link>
        </Button>
      </SignInCard>
    );
  }
  // A person signed in already is on their way out (above): no link to read or dead link to show them.
  if (status === 'signed_in' || link.kind === 'reading' || status === 'checking' || (!privateLink && options === undefined)) {
    return (
      <SignInCard title="Choose your password">
        <CardLoading />
      </SignInCard>
    );
  }
  if (link.kind === 'ok' && status === 'unreachable') {
    return <ChoosePasswordLinkRecovery kind="unreachable" privateLink={privateLink} canSignUp={false} />;
  }
  if (link.kind !== 'ok') {
    return <ChoosePasswordLinkRecovery kind={link.kind} privateLink={privateLink} canSignUp={options?.signUps === 'open' || options?.signUps === 'set_up'} />;
  }
  return (
    <SignInCard title="Choose your password">
      <p className="text-body text-ink-secondary">
        For <strong className="font-semibold break-all text-foreground">{link.email}</strong>. This finishes creating your account and signs you in.
      </p>
      {!privateLink && options ? <NetworkButtons networks={options.networks} comeBackTo={networkComeBack('/', true)} onProblem={setProblem} /> : null}
      <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
        {/* For password managers: the account this password is saved under. */}
        <input type="email" name="email" autoComplete="username" value={link.email} readOnly hidden />
        <Field label="Password" hint="At least 10 characters.">
          {(field) => <PasswordInput {...field} name="password" autoComplete="new-password" minLength={PASSWORD_MIN} data-first-field required />}
        </Field>
        {askCode ? (
          <Field label="Set-up code" hint="This browser has not entered it yet. It is in the log of this copy of Builtiz.">
            {(field) => <Input {...field} name="code" autoComplete="off" spellCheck={false} required autoFocus />}
          </Field>
        ) : null}
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting || made} waitingWords="Creating your account…">
          Create account
        </MainButton>
      </form>
      <LegalLine />
      {privateLink ? (
        <Link href="/sign-in" className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      ) : null}
    </SignInCard>
  );
}

export function NewPasswordScreen() {
  const router = useRouter();
  const query = useSearchParams();
  const token = query.get('token');
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [dead, setDead] = useState(!token || Boolean(query.get('error')));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    if (password.length < PASSWORD_MIN) return setProblem(TOO_SHORT);
    if (password.length > PASSWORD_MAX) return setProblem('A password can have at most 128 characters.');
    setWaiting(true);
    setProblem(null);
    const outcome = await saveNewPassword(token ?? '', password);
    if (outcome.kind === 'ok') return router.replace('/sign-in?reset=1');
    setWaiting(false);
    if (outcome.kind === 'refused' || outcome.kind === 'wrong') setDead(true);
    else setProblem(problemOf(outcome, UNREACHABLE));
  };

  if (dead) {
    return (
      <SignInCard title="This link no longer works">
        <p className="text-body text-ink-secondary">A reset link works once, for 1 hour. Your password was not changed.</p>
        <Button asChild size="lg" className="h-10 w-full font-semibold">
          <Link href="/forgot-password">Send a new link</Link>
        </Button>
        <Link href="/sign-in" className={`${quietLink} text-center`} data-slot="quiet-link">
          Back to sign in
        </Link>
      </SignInCard>
    );
  }
  return (
    <SignInCard title="Choose a new password">
      <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
        <Field label="New password" hint="At least 10 characters. Saving it signs out your other devices.">
          {(field) => <PasswordInput {...field} name="password" autoComplete="new-password" minLength={PASSWORD_MIN} data-first-field required />}
        </Field>
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting} waitingWords="Saving…">
          Save password
        </MainButton>
      </form>
    </SignInCard>
  );
}

export function SetUpScreen() {
  const router = useRouter();
  const next = nextPlace(useSearchParams().get('next'));
  const options = useSignInOptions();
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    // Once somebody has an account, there is nothing to set up.
    if (options && options.signUps !== 'set_up') router.replace(withNext('/sign-in', next));
  }, [options, router, next]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    if (!code) return setProblem('Enter the code from the log.');
    setWaiting(true);
    setProblem(null);
    const outcome = await enterSetupCode(code);
    if (outcome.kind === 'ok') return router.push(withNext('/create-account', next));
    setWaiting(false);
    setProblem(problemOf(outcome, "That code doesn't match the one in the log."));
  };

  if (options === undefined) return <SignInCard title="Set up Builtiz"><CardLoading /></SignInCard>;
  if (options === null) return (
    <SignInCard title="Set up Builtiz">
      <CardMessage tone="problem">Builtiz could not check whether set-up is needed.</CardMessage>
      <Button type="button" variant="outline" className="min-h-11" data-first-field onClick={() => window.location.reload()}>
        Check again
      </Button>
      <Link href={withNext('/sign-in', next)} className={quietLink}>Back to sign in</Link>
    </SignInCard>
  );

  return (
    <SignInCard title="Set up Builtiz">
      <p className="text-body text-ink-secondary">
        Nobody has an account on this copy of Builtiz yet. To create the first one, enter the set-up code. Builtiz writes it to its log each time it starts.
      </p>
      <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
        <Field label="Set-up code" hint="12 letters and digits, in 3 groups.">
          {(field) => <Input {...field} name="code" autoComplete="off" autoCapitalize="off" spellCheck={false} data-first-field required className="font-mono" />}
        </Field>
        {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
        <MainButton waiting={waiting} waitingWords="Checking…">
          Continue
        </MainButton>
      </form>
    </SignInCard>
  );
}

/**
 * The terms and the privacy policy, linked before an account is made (X's and LinkedIn's rules), on a copy with
 * public pages. Agreeing to both: YouTube's Developer Policies ask that people agree to the privacy policy first (III.A.2). Each opens in a new tab, so a half-filled form stays as it is.
 */
function LegalLine({ legal = legalLinks() }: { legal?: LegalLinks | null }) {
  if (!legal) return null;
  return (
    <p className="text-center text-body text-ink-secondary">
      By creating an account, you agree to the{' '}
      <a href={legal.terms} target="_blank" rel="noopener" className={`${quietLink} underline underline-offset-2`} data-slot="quiet-link">
        Terms of service
      </a>{' '}
      and the{' '}
      <a href={legal.privacy} target="_blank" rel="noopener" className={`${quietLink} underline underline-offset-2`} data-slot="quiet-link">
        Privacy policy
      </a>
      .
    </p>
  );
}
