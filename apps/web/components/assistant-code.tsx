'use client';

import { assistantPostEmailsOf, type AssistantRequest, type Me, type SocialAccount } from '@builtiz/contracts';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AllowLimits, CONSENT_CARD, ConsentAccountListRetry, EmailBeforePostsBox, NO_DESTINATIONS_ID } from '@/components/assistant-allow';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { canChooseAssistantPostingAccount } from '@/lib/assistant-account-access';
import { allowCode, COMMAND_LINE_CHOICES, CONSENT_CHANGED, CONSENT_UNAVAILABLE, consentChoice, consentReview, denyCode, describeCode, type EmailBox, notAnsweredLine, readCode, reviewAgainChoice, shownCode, startingChoice } from '@/lib/assistants';
import { fetchMe } from '@/lib/sign-in-api';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { CardLoading, CardMessage, Field, MainButton, SignInCard } from './sign-in/pieces';

type Asking = { code: string; request: AssistantRequest; socialAccounts: SocialAccount[] | null; email: string; account: string | null };
type Screen = 'loading' | 'enter' | 'unreachable' | Asking | { done: string; allowed: boolean };

const HERE = '/assistants/code';
const signIn = () => window.location.replace(`/sign-in?next=${encodeURIComponent(HERE)}`);
const MISTYPED = 'Type the 8 letters and numbers your terminal shows, like ABCD-EFGH.';

/**
 * Where a terminal's sign-in is allowed (`builtiz login`, RFC 8628). The person types the code their terminal shows,
 * then sees the permission screen's choices for Builtiz's command line. The code is never taken from the address: a
 * link with a code in it can come from a stranger who started the sign-in on their own computer, and typing it from
 * the terminal is what proves it is the person's own (device-code phishing). A signed-out person signs in first.
 */
export function AssistantCodeScreen() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [typed, setTyped] = useState('');
  const codeErrorId = useId();
  const [message, setMessage] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice>(() => startingChoice(null, null));
  const [emails, setEmails] = useState<EmailBox>({ read: null, ticked: null });
  const [waiting, setWaiting] = useState<'continue' | 'allow' | 'deny' | null>(null);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const reviewingCode = useRef<string | null>(null);

  const start = async () => {
    setScreen('loading');
    const person = await fetchMe().catch(() => undefined);
    if (person === null) return signIn();
    if (person === undefined) return setScreen('unreachable');
    setMe(person);
    setScreen('enter');
  };
  useEffect(() => void start(), []);

  // When the card changes, the keyboard and a screen reader go to its heading, or to the code field when it asks for one.
  useEffect(() => {
    if (screen === 'loading') return;
    const field = screen === 'enter' ? card.current?.querySelector<HTMLInputElement>('input[name="code"]') : null;
    const heading = card.current?.querySelector<HTMLElement>('h1');
    if (field) field.focus();
    else if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    if (typeof screen === 'object' && 'request' in screen) document.title = `Allow ${screen.request.name} to use Builtiz? · Builtiz`;
    else if (screen === 'enter') document.title = 'Enter the code from your terminal · Builtiz';
    else if (typeof screen === 'object' && 'done' in screen) document.title = screen.allowed ? `You allowed ${screen.done} · Builtiz` : 'Nothing was connected · Builtiz';
  }, [screen]);

  const frame = (title: string, body: ReactNode) => (
    <div ref={card} className={CONSENT_CARD}>
      <SignInCard title={title}>{body}</SignInCard>
    </div>
  );

  const loadCode = async (code: string) => {
    const refresh = reviewingCode.current === code;
    setWaiting('continue');
    setMessage(null);
    if (refresh) setScreen('enter');
    const person = await fetchMe().catch(() => undefined);
    if (!person) {
      setWaiting(null);
      if (person === null) return signIn();
      return setScreen('unreachable');
    }
    setMe(person);
    const described = await describeCode(code, person.accountId);
    if (described.kind !== 'ok') {
      setWaiting(null);
      if (described.kind === 'signed_out') return signIn();
      return setMessage(described.kind === 'refused' ? described.message : "Builtiz couldn't check this code right now. Nothing was connected. Try again in 1 minute.");
    }
    const socialAccounts = await listSocialAccounts(person.accountId).then((answer) => answer.accounts).catch(() => null);
    const usable = socialAccounts === null ? null : socialAccounts.filter(canChooseAssistantPostingAccount).map((account) => account.id);
    setChoice(refresh ? reviewAgainChoice(described.value.connected, usable) : startingChoice(described.value.connected, usable));
    const read = assistantPostEmailsOf(person);
    setEmails({ read, ticked: read });
    if (refresh) setMessage(CONSENT_CHANGED);
    setScreen({ code, request: described.value, socialAccounts, email: person.user.email, account: person.accountId });
    setWaiting(null);
  };

  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (waiting) return;
    const code = readCode(typed);
    if (!code) return setMessage(MISTYPED);
    void loadCode(code);
  };

  if (screen === 'loading') return frame('Connect your terminal', <CardLoading />);
  if (screen === 'unreachable') {
    return frame(
      'Builtiz did not answer',
      <>
        <p className="text-body text-ink-secondary">Nothing was connected. Try again in 1 minute.</p>
        <Button variant="secondary" size="lg" className="h-10 w-full" onClick={() => void start()}>
          Try again
        </Button>
      </>,
    );
  }
  if (screen === 'enter') {
    return frame(
      'Enter the code from your terminal',
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => void ask(event)} noValidate>
        {me ? <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">Signed in as {me.user.email}.</p> : null}
        <p className="text-body text-ink-secondary">
          Run <code className="font-mono">npx builtiz login</code> in your terminal. It shows a code: type it here.
        </p>
        <Field label="Code">
          {(field) => (
            <Input
              {...field}
              name="code"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                setMessage(null);
              }}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={20}
              placeholder="ABCD-EFGH"
              className="font-mono uppercase tracking-widest"
              aria-invalid={message ? true : undefined}
              aria-describedby={message ? codeErrorId : undefined}
            />
          )}
        </Field>
        {message ? <div id={codeErrorId}><CardMessage tone="problem">{message}</CardMessage></div> : null}
        <MainButton type="submit" waiting={waiting === 'continue'} waitingWords="Checking…">
          Continue
        </MainButton>
      </form>,
    );
  }
  if ('done' in screen) {
    return screen.allowed
      ? frame(`You allowed ${screen.done}`, <p className="text-body text-ink-secondary">Go back to your terminal: it finishes signing in by itself. You can close this tab.</p>)
      : frame('Nothing was connected', <p className="text-body text-ink-secondary">Your terminal shows this too, if it is still open. You can close this tab.</p>);
  }

  const { code, request } = screen;
  const { name } = request;
  const review = screen.account ? consentReview(request, screen.account) : null;
  const submittedChoice = consentChoice(choice, screen.socialAccounts);
  const retryAccounts = async () => {
    if (loadingAccounts || !screen.account) return;
    setLoadingAccounts(true);
    const accounts = await listSocialAccounts(screen.account).then(answer => answer.accounts).catch(() => null);
    if (accounts) setScreen(current => current === screen ? { ...screen, socialAccounts: accounts } : current);
    setLoadingAccounts(false);
  };
  const answer = async (allow: boolean) => {
    if (waiting || (allow && (!review || !submittedChoice))) return;
    setWaiting(allow ? 'allow' : 'deny');
    setMessage(null);
    const result = allow && review && submittedChoice ? await allowCode(code, submittedChoice, emails, review) : await denyCode(code);
    setWaiting(null);
    if (result.kind === 'ok') return setScreen({ done: name, allowed: allow });
    if (result.kind === 'signed_out') return signIn();
    if (allow && result.kind === 'refused' && result.status === 409) {
      reviewingCode.current = code;
      return void loadCode(code);
    }
    if (allow && result.kind === 'refused' && result.status === 404) {
      return setScreen({ ...screen, account: null });
    }
    if (result.kind === 'refused' && result.status === 400 && !/social account/i.test(result.message)) {
      // Past its 10 minutes or already answered: neither button can work any more, so the person starts again.
      setTyped('');
      setMessage(result.message);
      return setScreen('enter');
    }
    setMessage(result.kind === 'refused' ? result.message : notAnsweredLine(allow));
  };
  const noAccountChosen = submittedChoice?.canPost === true && submittedChoice.socialAccountIds.length === 0;

  return frame(
    `Allow ${name} to use Builtiz?`,
    <>
      {screen.email ? <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">Signed in as {screen.email}.</p> : null}
      <div className="flex flex-col gap-1.5 rounded-md border border-border px-4 py-3">
        <p className="text-body text-ink-secondary">Code</p>
        <p className="font-mono text-title font-semibold tracking-widest">{shownCode(code)}</p>
      </div>
      <p className="text-body text-ink-secondary">
        Check it matches the code in your terminal. Allow it only if you ran <code className="font-mono">builtiz login</code> yourself a moment ago, never for a code someone sent you.
      </p>
      {/* Not a form: Enter on a choice must never press Allow. */}
      <div className="flex min-w-0 flex-col gap-4">
        <AssistantChoices name={name} value={choice} onChange={setChoice} socialAccounts={screen.socialAccounts} place="allow" disabled={waiting !== null} choices={COMMAND_LINE_CHOICES} />
        {screen.socialAccounts === null && screen.account ? <ConsentAccountListRetry waiting={loadingAccounts} onRetry={() => void retryAccounts()} /> : null}
        <EmailBeforePostsBox name={name} canPost={choice.canPost} emails={emails} onChange={setEmails} disabled={waiting !== null} />
        <AllowLimits name={name} canPost={choice.canPost} noAccountChosen={noAccountChosen} savedContentOn={request.connected?.canReadSavedContent === true} />
        {!review ? (
          <CardMessage tone="problem">
            {CONSENT_UNAVAILABLE}{' '}
            <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>Reload page</Button>
          </CardMessage>
        ) : message ? <CardMessage tone="problem">{message}</CardMessage> : null}
        <MainButton type="button" aria-describedby={noAccountChosen ? NO_DESTINATIONS_ID : undefined} disabled={!review || !submittedChoice} waiting={waiting === 'allow'} waitingWords="Allowing…" onClick={() => void answer(true)}>
          Allow
        </MainButton>
        <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting !== null || undefined} onClick={() => void answer(false)}>
          Not now
        </Button>
      </div>
    </>,
  );
}
