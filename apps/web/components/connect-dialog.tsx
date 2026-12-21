'use client';

import { useRouter } from 'next/navigation';
import type { Connected, SocialAccount } from '@builtiz/contracts';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { refreshCalendar } from '../lib/calendar-store';
import { closeConnectForm, type OpenForm } from '../lib/connect-form';
import { ownedBy } from '../lib/owned-work';
import { rereadOpenPost } from '../lib/post-actions';
import { newTimesButton } from '../lib/missed-posts';
import { refreshPostLists } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import {
  APP_PASSWORD_EXPLAINED,
  APP_PASSWORD_USED_ONCE,
  APP_PASSWORDS_ADDRESS,
  checkBeforeSending,
  CHECKING_WITH_BLUESKY,
  connectedWords,
  connectKind,
  emptiesPassword,
  fieldOf,
  formKind,
  formWords,
  problemWords,
  shownHandle,
  type FormProblem,
} from '../lib/social-accounts';
import { shownName } from '../lib/shown-name';
import { connectAndSettle, connectBluesky, ConnectRefused, listSocialAccounts } from '../lib/social-accounts-api';
import { loadSocialAccounts, socialAccountConnected, useSocialAccounts } from '../lib/social-accounts-store';
import { giveNewTimesNow } from '../lib/social-post-actions';
import { useTimeZone } from '../lib/time-zone';
import { socialAccountAccessHref } from '../lib/social-account-access';
import { say } from '../lib/toasts';
import { CardMessage, Field, MainButton, PasswordInput } from './sign-in/pieces';

/** How long the message about posts that need a new time stays: long enough to read and to press its button. */
const NEW_TIMES_MS = 30_000;

/**
 * The form that connects a Bluesky account, or reconnects one: a handle and an app password. It opens over the
 * place the person is in (components/connect-dialog-host.tsx). For a reconnect, or a disconnected account
 * connected again, the handle is shown as text: the form can only reconnect the account it names. The app
 * password lives only in this form's own state while it is open: it is sent once, never kept in a store or in
 * the browser, never logged, and gone when the form closes. A password that does not have the shape of an app
 * password may be the main password and is not sent at all (lib/social-accounts.ts `checkBeforeSending`). A
 * problem shows beside the field it is about, the form stays open and the cursor goes to that field.
 */
export function ConnectDialog({ asked }: { asked: OpenForm }) {
  const router = useRouter();
  const social = useSocialAccounts();
  const zone = useTimeZone();
  // Everything this form sends belongs to the account that opened it.
  const [owner] = useState(() => theSession().account());
  /** The social account to reconnect, as it was when the form opened; null for a new one. */
  const [account] = useState<SocialAccount | null>(() => social.accounts.find((row) => row.id === asked.accountId) ?? null);
  const kind = formKind(account);
  const words = formWords(kind, account ? shownName(account) : '');
  const [handle, setHandle] = useState(account?.handle ?? '');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [waiting, setWaiting] = useState(false);
  const handleField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  /** The social account a connect just worked for: the keyboard goes to its row when the form closes. */
  const connected = useRef<string | null>(null);
  const problemId = useId();
  const stepsId = useId();
  // A named account has no handle field: a problem about the handle shows above the button instead.
  const about = problem ? (account && fieldOf(problem) === 'handle' ? null : fieldOf(problem)) : null;
  /** The handle the problem was about, so the sentence does not change while the person corrects the field. */
  const [problemHandle, setProblemHandle] = useState('');

  const refuse = (next: FormProblem) => {
    setProblem(next);
    setProblemHandle(handle);
    if (emptiesPassword(next)) setPassword('');
    // The cursor goes to the field to correct; for a problem about neither, it stays where it is.
    const field = fieldOf(next);
    requestAnimationFrame(() => (field === 'handle' ? handleField.current : field === 'password' ? passwordField.current : null)?.focus());
  };

  const onConnected = (result: Connected, before: readonly SocialAccount[]) => {
    // The one row appears or changes in place, and the counts beside it are read once more behind it
    // (lib/social-accounts-store.ts). Posts went from on hold to scheduled: the lists and the Calendar read again.
    socialAccountConnected(result.account);
    refreshPostLists();
    refreshCalendar();
    // The post open behind this form shows what is true now, so the person stays on it.
    void rereadOpenPost(result.account.id, owner);
    connected.current = result.account.id;
    closeConnectForm();
    const said = connectedWords(result, connectKind(before, result.account.id));
    // Posts still need a new time: one press gives each the next open time (lib/missed-posts.ts), for the account
    // this form was opened by, and only to the missed posts of the social account just reconnected (its `stillOnHold`).
    const reconnected = { accountId: result.account.id };
    say(
      said.words,
      said.newTimes
        ? {
            tone: 'worked',
            duration: NEW_TIMES_MS,
            action: {
              label: newTimesButton(result.stillOnHold),
              onClick: () => void giveNewTimesNow(owner, zone.shown, reconnected),
            },
          }
        : {
            tone: 'worked',
            action: {
              label: 'View permissions',
              onClick: () => {
                if (theSession().stillSignedInAs(owner)) router.push(socialAccountAccessHref(result.account.id));
              },
            },
          },
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waiting) return;
    const checked = checkBeforeSending({ handle, appPassword: password });
    if (!checked.ok) return refuse(checked.problem);
    setProblem(null);
    setWaiting(true);
    const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
      connect: (input: { handle: string; appPassword: string }) => connectBluesky(input, owner),
      list: () => listSocialAccounts(owner),
    });
    // The list as it was before the press: it says what kind of connect this was, and what "connected now" proves.
    const before = social.accounts;
    const typed = shownHandle(checked.handle);
    try {
      const result = await connectAndSettle(calls, { handle: checked.handle, appPassword: checked.appPassword }, before, (row) => (account ? row.id === account.id : row.handle.toLowerCase() === typed));
      // The app password has done its one job.
      setPassword('');
      onConnected(result, before);
    } catch (failure) {
      setWaiting(false);
      const next = failure instanceof ConnectRefused ? failure.problem : 'other';
      // Not known: the list behind the form is read again, so "Check the list" shows what is true.
      if (next === 'not_known') loadSocialAccounts(true);
      refuse(next);
    }
  };

  const problemSentence = problem ? problemWords(problem, problemHandle, kind) : null;
  const fieldProblem = (field: 'handle' | 'password') =>
    about === field ? (
      <p id={problemId} role="alert" className="mt-1.5 text-body text-not-posted-foreground">
        {problemSentence}
      </p>
    ) : null;

  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : closeConnectForm())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={waiting}
        // The cursor starts in the first field to fill: the handle, or the app password when the handle is known.
        // Placed here, when the dialog's fields are on the page: a field's own `autoFocus` does nothing in a dialog.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (account ? passwordField.current : handleField.current)?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // After a connect on the Social accounts screen the keyboard goes to that account's row. Otherwise back
          // to the button that opened the form; when that is gone (a post's "Reconnect" after it worked), to the
          // pane's main button, or to the place itself.
          const row = connected.current ? document.querySelector<HTMLElement>(`[data-account="${CSS.escape(connected.current)}"]`) : null;
          const opener = asked.opener?.isConnected ? asked.opener : null;
          const to = row ?? opener ?? document.querySelector<HTMLElement>('[data-main-action]') ?? document.querySelector<HTMLElement>('[data-accounts-list]') ?? document.querySelector<HTMLElement>('main h1');
          if (!to) return;
          event.preventDefault();
          if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
          to.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold [overflow-wrap:anywhere]">{words.title}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{account ? 'Sign in with an app password.' : 'Sign in with your Bluesky handle and an app password.'}</DialogDescription>
        </div>
        <form className="flex flex-col gap-3.5" noValidate aria-busy={waiting || undefined} onSubmit={(event) => void submit(event)}>
          {account ? (
            // Text, not a field: this form reconnects the account it names, and no other.
            <dl className="flex flex-col gap-1.5">
              <dt className="text-body font-semibold">Handle</dt>
              <dd className="[overflow-wrap:anywhere]">{shownName(account)}</dd>
            </dl>
          ) : (
            <Field label="Handle">
              {(field) => (
                <>
                  <Input
                    {...field}
                    ref={handleField}
                    name="handle"
                    value={handle}
                    readOnly={waiting}
                    placeholder="name.bsky.social"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="email"
                    maxLength={300}
                    aria-invalid={about === 'handle' || undefined}
                    aria-describedby={about === 'handle' ? problemId : undefined}
                    onChange={(event) => setHandle(event.target.value)}
                  />
                  {fieldProblem('handle')}
                </>
              )}
            </Field>
          )}
          <Field label="App password" hint={APP_PASSWORD_USED_ONCE}>
            {(field) => (
              <>
                <PasswordInput
                  {...field}
                  ref={passwordField}
                  name="app-password"
                  value={password}
                  readOnly={waiting}
                  placeholder="xxxx-xxxx-xxxx-xxxx"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={300}
                  aria-invalid={about === 'password' || undefined}
                  aria-describedby={[about === 'password' ? problemId : null, field['aria-describedby'], stepsId].filter(Boolean).join(' ')}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {fieldProblem('password')}
              </>
            )}
          </Field>
          <div id={stepsId} className="flex flex-col gap-2 rounded-lg bg-background px-3 py-2.5 text-body text-ink-secondary">
            <ol className="flex list-decimal flex-col gap-1 pl-4">
              <li>
                Open{' '}
                <a
                  href={APP_PASSWORDS_ADDRESS}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-slot="quiet-link"
                  // On a touch screen the link is 44 px tall to press, without moving the lines around it.
                  className="rounded-sm text-link underline underline-offset-2 pointer-coarse:py-3.5"
                >
                  "App passwords" in Bluesky's settings
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                .
              </li>
              <li>Add an app password. You don't need to allow access to direct messages.</li>
              <li>Paste it here.</li>
            </ol>
            <p>{APP_PASSWORD_EXPLAINED}</p>
          </div>
          {problemSentence && about === null ? <CardMessage tone="problem">{problemSentence}</CardMessage> : null}
          {/* Read when the reader is free, while Builtiz asks Bluesky: the button's own words change without being announced. */}
          <span role="status" aria-live="polite" className="sr-only">
            {waiting ? CHECKING_WITH_BLUESKY : ''}
          </span>
          <div className="flex flex-col gap-2">
            <MainButton waiting={waiting} waitingWords={CHECKING_WITH_BLUESKY}>
              {words.button}
            </MainButton>
            <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting || undefined} onClick={() => (waiting ? undefined : closeConnectForm())}>
              Close
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
