'use client';

import { browserStorage } from '@/lib/kept-text';
import { forgetSignUpPlace } from '@/lib/sign-up-place';
import { ASSISTANT_REQUEST_ENDED, assistantPostEmailsOf, type AssistantRequest, type SocialAccount } from '@builtiz/contracts';
import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { Button } from '@/components/ui/button';
import { choicesReader, consentFingerprint, keepChoices } from '@/lib/allow-choices';
import { ASSISTANT_STATS_NOTICE, canChooseAssistantPostingAccount } from '@/lib/assistant-account-access';
import { allowDraftsRequest, allowRequest, CONSENT_CHANGED, CONSENT_UNAVAILABLE, consentChoice, consentReview, denyRequest, describeRequest, DRAFTS_ONLY_LIMIT, EMAIL_SWITCH_LABEL, emailBoxHint, type EmailBox, notAnsweredLine, POSTING_LIMITS, reviewAgainChoice, startingChoice } from '@/lib/assistants';
import { authorizeAgain } from '@/lib/proxy-rules';
import { fetchMe } from '@/lib/sign-in-api';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { tabStorage } from '@/lib/use-last-place';
import { CardLoading, CardMessage, MainButton, SignInCard } from './sign-in/pieces';

type Loaded = { request: AssistantRequest; socialAccounts: SocialAccount[] | null; email: string | null; account: string | null };
type Screen = Loaded | 'expired' | 'unreachable' | { done: string; allowed: boolean } | undefined;

// Leave room for keyboard outlines and enable actions at full contrast, including after a retry.
export const CONSENT_CARD = 'min-w-0 [&_h1]:focus:outline-hidden [&_h1]:[overflow-wrap:anywhere] [&_button]:scroll-my-2 [&_button]:transition-colors [&_input]:scroll-my-2';
export const NO_DESTINATIONS_ID = 'assistant-no-destinations';

const signInAgain = (request: string) => window.location.replace(`/sign-in?next=${encodeURIComponent(`/assistants/allow?${request}`)}`);

/**
 * The permission screen an AI assistant opens when it connects: "Allow Claude to use Builtiz?", who is signed in,
 * where the code goes, what it may do and where it may post, the limits, Allow and Not now. A signed-out person is
 * sent to sign in and comes back here with the same request. Nothing on the screen but Allow lets the assistant in:
 * Enter in a choice never sends anything (there is no form).
 */
export function AssistantAllowScreen() {
  const [request, setRequest] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>(undefined);
  const [message, setMessage] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice>(() => startingChoice(null, null));
  // "Email me before an AI assistant posts": the account's setting, ticked while it is on. Null when it couldn't be read
  // (or the API can't save it): no box, and Allow leaves the setting as it is. Allow sends it only if the box changed.
  const [emails, setEmails] = useState<EmailBox>({ read: null, ticked: null });
  const [waiting, setWaiting] = useState<'allow' | 'deny' | null>(null);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const [readKept] = useState(choicesReader);
  const reviewingAgain = useRef(false);

  const load = useCallback(async (search: string) => {
    setScreen(undefined);
    const me = await fetchMe().catch(() => undefined);
    if (me === null) return signInAgain(search);
    if (!me) return setScreen('unreachable');
    const described = await describeRequest(search, me.accountId);
    if (described.kind === 'signed_out') return signInAgain(search);
    if (described.kind === 'refused') {
      if (described.status !== 400) return setScreen('unreachable');
      setMessage(described.message);
      return setScreen('expired');
    }
    if (described.kind === 'unreachable') return setScreen('unreachable');
    const socialAccounts = described.value.draftsOnlySignIn ? [] : await listSocialAccounts(me.accountId).then((answer) => answer.accounts).catch(() => null);
    forgetSignUpPlace(browserStorage());
    const usable = socialAccounts === null ? null : socialAccounts.filter(canChooseAssistantPostingAccount).map((account) => account.id);
    const review = consentReview(described.value, me.accountId);
    const [requestKey, reviewKey] = await Promise.all([consentFingerprint(search), review ? consentFingerprint(JSON.stringify(review)) : null]);
    const kept = readKept(tabStorage(), me.accountId, requestKey, usable, reviewKey);
    const refresh = reviewingAgain.current || kept === 'stale';
    const restored = review && !refresh && !described.value.draftsOnlySignIn ? kept : null;
    setChoice(restored ? { canPost: restored.canPost, socialAccountIds: restored.socialAccountIds } : refresh
      ? reviewAgainChoice(described.value.connected, usable)
      : startingChoice(described.value.connected, usable));
    const read = assistantPostEmailsOf(me);
    setEmails({ read, ticked: read !== null && restored?.emails != null ? restored.emails : read });
    if (refresh) setMessage(CONSENT_CHANGED);
    setScreen({ request: described.value, socialAccounts, email: me.user.email, account: me.accountId });
  }, [readKept]);

  // The assistant's sign-in link the API did not answer (the web app's proxy sends the browser here with it): Try again
  // opens that link again, which brings a new request.
  const [again, setAgain] = useState<string | null>(null);

  useEffect(() => {
    const search = window.location.search.slice(1);
    const link = authorizeAgain(search);
    if (link) {
      setAgain(link);
      return setScreen('unreachable');
    }
    setRequest(search);
    if (!search) setScreen('expired');
    else void load(search);
  }, [load]);

  // When the card changes (the question arrives, or it can't be used), the keyboard and a screen reader go to its
  // heading, and the tab says what is asked.
  useEffect(() => {
    const heading = card.current?.querySelector<HTMLElement>('h1');
    if (!heading || screen === undefined) return;
    heading.tabIndex = -1;
    heading.focus();
    if (typeof screen === 'object' && 'request' in screen) document.title = `Allow ${screen.request.name} to use Builtiz? · Builtiz`;
    else if (screen === 'expired') document.title = "This request can't be used · Builtiz";
  }, [screen]);

  const frame = (title: string, body: ReactNode) => (
    <div ref={card} className={CONSENT_CARD}>
      <SignInCard title={title}>{body}</SignInCard>
    </div>
  );

  if (screen === undefined) return frame('Connect an AI assistant', <CardLoading />);
  if (screen === 'expired') {
    return frame(
      "This request can't be used",
      <p className="text-body text-ink-secondary">{message ?? 'This request ran out of time, or was already used. Nothing was connected. Start again from your AI assistant.'}</p>,
    );
  }
  if (screen === 'unreachable') {
    return frame(
      'Builtiz did not answer',
      <>
        <p className="text-body text-ink-secondary">Nothing was connected. Try again in 1 minute.</p>
        <Button variant="secondary" size="lg" className="h-10 w-full" onClick={() => (again ? window.location.assign(again) : request && void load(request))}>
          Try again
        </Button>
      </>,
    );
  }
  if ('done' in screen) {
    return screen.allowed
      ? frame(`You allowed ${screen.done}`, <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">Return to {screen.done} to finish connecting. You can close this tab.</p>)
      : frame('Nothing was connected', <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">You can close this tab.</p>);
  }

  const { name, address, draftsOnlySignIn, connected } = screen.request;
  const review = screen.account ? consentReview(screen.request, screen.account) : null;
  // A narrow sign-in has no posting controls. Echo only the reviewed settings, never a restored choice.
  const submittedChoice = draftsOnlySignIn
    ? { canPost: connected?.canPost ?? false, socialAccountIds: connected?.socialAccountIds ?? [] }
    : consentChoice(choice, screen.socialAccounts);
  const retryAccounts = async () => {
    if (loadingAccounts || !screen.account) return;
    setLoadingAccounts(true);
    const accounts = await listSocialAccounts(screen.account).then(answer => answer.accounts).catch(() => null);
    if (accounts) setScreen(current => current === screen ? { ...screen, socialAccounts: accounts } : current);
    setLoadingAccounts(false);
  };
  const answer = async (allow: boolean) => {
    if (!request || waiting || (allow && (!review || !submittedChoice))) return;
    setWaiting(allow ? 'allow' : 'deny');
    setMessage(null);
    const result = allow && review && submittedChoice
      ? await (draftsOnlySignIn ? allowDraftsRequest(request, submittedChoice, review) : allowRequest(request, submittedChoice, emails, review))
      : await denyRequest(request);
    if (result.kind === 'ok') {
      // Back to the assistant. An app on the person's computer opens from its own link (`cursor://…`) and this tab
      // stays: it then says what happened, never "Allowing…" for ever. A web address leaves this page, so it says nothing.
      const appLink = !/^https?:/i.test(result.value.url);
      window.location.assign(result.value.url);
      if (appLink) {
        setScreen({ done: name, allowed: allow });
        // Allowed, not yet connected: the app still has to collect its sign-in (Settings lists it once it has).
        document.title = allow ? `You allowed ${name} · Builtiz` : 'Nothing was connected · Builtiz';
      }
      return;
    }
    setWaiting(null);
    if (result.kind === 'signed_out') {
      // The sign-in ended while the screen was open: the choices wait in this tab for the same account to come back.
      if (!draftsOnlySignIn && screen.account && review && allow && submittedChoice) {
        const [requestKey, reviewKey] = await Promise.all([consentFingerprint(request), consentFingerprint(JSON.stringify(review))]);
        if (requestKey && reviewKey) keepChoices(tabStorage(), screen.account, requestKey, { ...submittedChoice, emails: emails.read === null ? null : emails.ticked }, reviewKey);
      }
      signInAgain(request);
    }
    else if (allow && result.kind === 'refused' && result.status === 409) {
      reviewingAgain.current = true;
      void load(request);
    } else if (allow && result.kind === 'refused' && result.status === 404) {
      setScreen({ ...screen, account: null });
    } else if (result.kind === 'refused' && result.message === ASSISTANT_REQUEST_ENDED) {
      // Left open past its 10 minutes, or already answered: neither button can work here any more.
      setMessage(result.message);
      setScreen('expired');
    } else setMessage(result.kind === 'refused' ? result.message : notAnsweredLine(allow));
  };
  const noAccountChosen = !draftsOnlySignIn && submittedChoice?.canPost === true && submittedChoice.socialAccountIds.length === 0;

  return frame(
    `Allow ${name} to use Builtiz?`,
    <>
      {screen.email ? <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">Signed in as {screen.email}.</p> : null}
      <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">
        {address ? (
          <>
            {name} connects through <span className="font-semibold text-foreground">{address}</span>.{' '}
          </>
        ) : null}
        Allow it only if you asked {name} to connect to Builtiz.
      </p>
      {/* Not a form: Enter on a choice must never press Allow. */}
      <div className="flex min-w-0 flex-col gap-4">
        {draftsOnlySignIn ? (
          <DraftSignIn name={name} keepsPosting={connected?.canPost === true} savedContentOn={connected?.canReadSavedContent === true} />
        ) : (
          <>
            <AssistantChoices name={name} value={choice} onChange={setChoice} socialAccounts={screen.socialAccounts} place="allow" disabled={waiting !== null} />
            {screen.socialAccounts === null && screen.account ? <ConsentAccountListRetry waiting={loadingAccounts} onRetry={() => void retryAccounts()} /> : null}
            <EmailBeforePostsBox name={name} canPost={choice.canPost} emails={emails} onChange={setEmails} disabled={waiting !== null} />
            <AllowLimits name={name} canPost={choice.canPost} noAccountChosen={noAccountChosen} savedContentOn={screen.request.connected?.canReadSavedContent === true} />
          </>
        )}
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
          {waiting === 'deny' ? `Going back to ${name}…` : 'Not now'}
        </Button>
      </div>
    </>,
  );
}

function SavedContentReset() {
  return <p className="text-body text-ink-secondary">Allowing again turns off access to saved templates and account groups. You can turn this on again in Settings, under AI assistants.</p>;
}

function DraftSignIn({ name, keepsPosting, savedContentOn }: { name: string; keepsPosting: boolean; savedContentOn: boolean }) {
  return (
    <div className="flex flex-col gap-3 text-body text-ink-secondary [overflow-wrap:anywhere]">
      <div className="rounded-lg border border-border bg-secondary p-3">
        <h2 className="mb-1 font-semibold text-foreground">Drafts only</h2>
        <p>{name} can see connected accounts, read posts and edit drafts. It can’t schedule or post with this sign-in.</p>
      </div>
      <p>Assistants see a private label for each X account.</p>
      <p>{ASSISTANT_STATS_NOTICE}</p>
      {keepsPosting ? <p>Other sign-ins keep their existing posting access.</p> : null}
      {savedContentOn ? <SavedContentReset /> : null}
      <p>You can review access or disconnect {name} in Settings, under AI assistants.</p>
    </div>
  );
}

/** "Email me before an AI assistant posts": the account's setting, shown only with posting chosen and the setting read. */
export function EmailBeforePostsBox({ name, canPost, emails, onChange, disabled }: { name: string; canPost: boolean; emails: EmailBox; onChange: (box: EmailBox) => void; disabled: boolean }) {
  if (!canPost || emails.ticked === null) return null;
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-foreground pointer-coarse:mt-0"
        checked={emails.ticked}
        disabled={disabled}
        onChange={(event) => onChange({ read: emails.read, ticked: event.target.checked })}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-semibold">{EMAIL_SWITCH_LABEL}</span>
        <span className="text-body text-muted-foreground [overflow-wrap:anywhere]">{emailBoxHint(name)}</span>
      </span>
    </label>
  );
}

/** "Limits that always apply", under the choices of the permission screen and the code screen. */
export function AllowLimits({ name, canPost, noAccountChosen, savedContentOn }: { name: string; canPost: boolean; noAccountChosen: boolean; savedContentOn: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      {savedContentOn ? <SavedContentReset /> : null}
      <p className="text-body font-semibold">Limits that always apply</p>
      <ul className="flex flex-col gap-1">
        {(canPost ? POSTING_LIMITS : [DRAFTS_ONLY_LIMIT]).map((line) => (
          <li key={line} className="flex items-start gap-2 text-body text-ink-secondary">
            <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {line}
          </li>
        ))}
        <li className="flex items-start gap-2 text-body text-ink-secondary [overflow-wrap:anywhere]">
          <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          You can change this or disconnect {name} at any time in Settings, under AI assistants.
        </li>
      </ul>
      {/* Keep the status mounted so clearing the last checkbox updates an existing live region. */}
      <div id={NO_DESTINATIONS_ID} role="status" aria-live="polite" aria-atomic="true" className="text-body text-ink-secondary empty:sr-only">
        {noAccountChosen ? "It can't post until you choose a social account for it." : null}
      </div>
    </div>
  );
}

export function ConsentAccountListRetry({ waiting, onRetry }: { waiting: boolean; onRetry: () => void }) {
  return (
    <CardMessage tone="problem">
      Builtiz couldn't load your social accounts. Try again to load the posting accounts, or choose Drafts only.{' '}
      <Button type="button" variant="outline" size="sm" aria-disabled={waiting || undefined} onClick={onRetry}>
        {waiting ? 'Loading social accounts…' : 'Try again'}
      </Button>
    </CardMessage>
  );
}
