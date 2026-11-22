'use client';

import type { Connected, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Ellipsis } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { refreshCalendar } from '../lib/calendar-store';
import { ownedBy } from '../lib/owned-work';
import { refreshPostLists, scheduledInMemory } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import {
  APP_PASSWORD_EXPLAINED,
  APP_PASSWORD_USED_ONCE,
  APP_PASSWORDS_ADDRESS,
  checkBeforeSending,
  CHECKING_WITH_BLUESKY,
  connectedWords,
  DISCONNECT_FAILED,
  disconnectedWords,
  disconnectQuestion,
  emptiesPassword,
  fieldOf,
  formKind,
  formWords,
  NOT_TURNED_ON,
  problemWords,
  rowWords,
  SCHEDULED_LIST,
  scheduledFor,
  SOCIAL_ACCOUNTS,
  TEST_POSTS_FAILED,
  testNetworkNotice,
  testPostsMovedWords,
  type FormProblem,
} from '../lib/social-accounts';
import { connectBluesky, ConnectRefused, disconnectSocialAccount, isGone, moveTestNetworkPosts } from '../lib/social-accounts-api';
import { loadSocialAccounts, socialAccountConnected, socialAccountDisconnected, testNetworkPostsMoved, useSocialAccounts } from '../lib/social-accounts-store';
import { useTimeZone } from '../lib/time-zone';
import { failureToast } from '../lib/toasts';
import { EmptyState } from './empty-state';
import { NetworkIcon } from './network-mark';
import { Notice } from './notice';
import { Section } from './section';
import { CardMessage, Field, MainButton, PasswordInput } from './sign-in/pieces';
import { TopBar } from './top-bar';

/** How long the message about posts still on hold stays: long enough to read and to press "See posts". */
const SEE_POSTS_MS = 30_000;

/**
 * The Social accounts place: the accounts Builtiz posts to, one row each, and the one way to connect another.
 * There is one network today, so "Connect Bluesky" opens its form at once. What every row, message and question
 * says is plain code (lib/social-accounts.ts); the list is the one in memory (lib/social-accounts-store.ts).
 */
export function SocialAccountsScreen() {
  const social = useSocialAccounts();
  const router = useRouter();
  const params = useSearchParams();
  const zone = useTimeZone();
  // Everything this screen sends belongs to the account that opened it.
  const [owner] = useState(() => theSession().account());
  /** The open form: for a new social account (`account` null), or for one to reconnect. Null while closed. */
  const [form, setForm] = useState<{ account: SocialAccount | null } | null>(null);
  const [asking, setAsking] = useState<{ account: SocialAccount; scheduled: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  /** Where the keyboard goes when the form closes after a connect: the row of that account. */
  const connectedRow = useRef<string | null>(null);
  /** The button that opened the form, to give the keyboard back to when the form is closed without a connect. */
  const opener = useRef<HTMLElement | null>(null);
  const openForm = (account: SocialAccount | null) => {
    opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setForm({ account });
  };
  const { status, accounts, turnedOn, onTestNetwork } = social;

  // The count of posts on the test network changes elsewhere (a post is scheduled or posted): this screen reads
  // the list once more, behind what it shows, each time it is opened.
  const statusAtOpen = useRef(status);
  useEffect(() => {
    if (statusAtOpen.current === 'ready') loadSocialAccounts(true);
  }, []);

  // A banner, or a post on hold, opens this place with the form for one account (`?reconnect=<id>`), and the
  // composer's link with the form for a new one (`?connect=1`). The address is then put back to the place's own,
  // so closing the form, a reload or Back do not open it again.
  const asked = params.get('reconnect') ?? (params.get('connect') ? 'new' : null);
  useEffect(() => {
    if (!asked || status !== 'ready') return;
    if (turnedOn) setForm({ account: asked === 'new' ? null : (accounts.find((account) => account.id === asked) ?? null) });
    router.replace(SOCIAL_ACCOUNTS, { scroll: false });
    // Only when the address asks: the accounts are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, status]);

  const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    disconnect: (id: string) => disconnectSocialAccount(id, owner),
    moveTestPosts: (id: string) => moveTestNetworkPosts(id, owner),
  });

  /** Posts went on hold or were scheduled again: the lists and the Calendar in memory show it the next time they are seen. */
  const postsChanged = () => {
    refreshPostLists();
    refreshCalendar();
  };

  const onConnected = useCallback(
    (result: Connected, known: boolean) => {
      // The one row appears or changes in place; the counts beside it are read once more, behind it.
      socialAccountConnected(result.account);
      loadSocialAccounts(true);
      refreshPostLists();
      refreshCalendar();
      connectedRow.current = result.account.id;
      setForm(null);
      const words = connectedWords(result, known, zone.shown, Date.now());
      // One message: two would stack, and the newer one would cover the first.
      if (words.stillOnHold) toast(`${words.first} ${words.stillOnHold}`, { duration: SEE_POSTS_MS, action: { label: 'See posts', onClick: () => router.push(SCHEDULED_LIST) } });
      else toast(words.first);
    },
    [router, zone.shown],
  );

  const disconnect = async (account: SocialAccount) => {
    if (busy) return;
    setBusy(true);
    try {
      const { onHold } = await calls.disconnect(account.id);
      socialAccountDisconnected(account.id, onHold);
      postsChanged();
      toast(disconnectedWords(account.handle, onHold));
    } catch (problem) {
      // Already gone (disconnected in another tab): the list is read again, and says so by itself.
      if (isGone(problem)) loadSocialAccounts(true);
      failureToast(isGone(problem) ? 'This social account was already disconnected. Nothing was changed.' : DISCONNECT_FAILED);
    }
    setBusy(false);
    // The pressed row may be gone: the keyboard's place moves to the list, not to the top of the page.
    requestAnimationFrame(() => list.current?.focus());
  };

  const notice = status === 'ready' ? testNetworkNotice(accounts, onTestNetwork) : null;
  const moveTestPosts = async () => {
    if (busy || !notice) return;
    const to = accounts.find((account) => account.id === notice.accountId);
    if (!to) return;
    setBusy(true);
    try {
      const { moved } = await calls.moveTestPosts(to.id);
      testNetworkPostsMoved();
      postsChanged();
      toast(testPostsMovedWords(moved, to));
    } catch {
      failureToast(TEST_POSTS_FAILED);
    }
    setBusy(false);
    requestAnimationFrame(() => list.current?.focus());
  };

  const connectButton = (
    <Button onClick={() => openForm(null)}>
      Connect Bluesky
    </Button>
  );

  return (
    <>
      {/* One blue button on the screen: here, or in the middle of the screen while there is no social account yet. */}
      <TopBar title="Social accounts">{status === 'ready' && turnedOn && accounts.length > 0 ? connectButton : null}</TopBar>
      <div className="mx-auto flex w-full max-w-column flex-col gap-3">
        {status === 'ready' && !turnedOn ? (
          <Notice tone="note" role="status">
            {NOT_TURNED_ON}
          </Notice>
        ) : null}
        {notice ? (
          <Notice
            role="status"
            actions={
              <Button variant="outline" size="sm" aria-disabled={busy || undefined} className="max-w-full pointer-coarse:h-11" onClick={() => void moveTestPosts()}>
                <span className="truncate">{notice.button}</span>
              </Button>
            }
          >
            {notice.words}
          </Notice>
        ) : null}
        <Section aria-label="Your social accounts" aria-busy={status === 'idle' || status === 'loading' || undefined}>
          {status === 'idle' || status === 'loading' ? (
            <div className="flex flex-col gap-4 px-4 py-4 sm:px-[22px]">
              <span role="status" className="sr-only">
                Loading your social accounts…
              </span>
              {[0, 1].map((row) => (
                <div key={row} className="flex items-center gap-3">
                  <Skeleton className="size-9 rounded-lg" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {status === 'failed' ? (
            <EmptyState
              role="alert"
              title="Builtiz couldn't load your social accounts"
              action={
                <Button variant="secondary" onClick={() => loadSocialAccounts()}>
                  Try again
                </Button>
              }
            >
              <p>Nothing was changed. Check your connection, then try again.</p>
            </EmptyState>
          ) : null}
          {status === 'ready' && accounts.length === 0 ? (
            <EmptyState title="No social account connected yet" action={turnedOn ? connectButton : null}>
              {turnedOn ? <p>Connect Bluesky to post there. It is free and takes about 1 minute.</p> : null}
              <p>{turnedOn ? 'You can write and schedule posts first. They wait on the test network and appear nowhere until you connect.' : 'You can write and schedule posts. They wait on the test network and appear nowhere.'}</p>
            </EmptyState>
          ) : null}
          {status === 'ready' && accounts.length > 0 ? (
            <ul ref={list} tabIndex={-1} aria-label="Your social accounts" className="rounded-2xl px-4 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-[22px]">
              {accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  canConnect={turnedOn}
                  busy={busy}
                  onReconnect={() => openForm(account)}
                  onDisconnect={() => setAsking({ account, scheduled: account.state === 'connected' ? scheduledFor(account.id, scheduledInMemory(), Date.now()) : account.onHold > 0 ? null : 0 })}
                />
              ))}
            </ul>
          ) : null}
        </Section>
      </div>

      {form ? (
        <ConnectDialog
          account={form.account}
          owner={owner}
          known={(id) => accounts.some((account) => account.id === id)}
          onConnected={onConnected}
          onClose={() => setForm(null)}
          onCloseAutoFocus={(event) => {
            const id = connectedRow.current;
            connectedRow.current = null;
            const row = id ? list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(id)}"]`) : null;
            // After a connect the keyboard goes to that account's row. After Close it goes back to the button that
            // opened the form, or to the list when there is none (the form was opened by a link from another place).
            const back = opener.current?.isConnected ? opener.current : null;
            opener.current = null;
            const to = row ?? back ?? list.current ?? document.querySelector<HTMLElement>('main h1');
            if (!to) return;
            event.preventDefault();
            if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
            to.focus();
          }}
        />
      ) : null}

      <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <AlertDialogContent>
          {asking ? <DisconnectQuestion account={asking.account} scheduled={asking.scheduled} onConfirm={() => void disconnect(asking.account)} /> : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The question before a disconnect, which Builtiz cannot undo: the sign-in is deleted (docs/ui-copy.md, Confirmation). */
function DisconnectQuestion({ account, scheduled, onConfirm }: { account: SocialAccount; scheduled: number | null; onConfirm: () => void }) {
  const words = disconnectQuestion(account, scheduled);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="[overflow-wrap:anywhere]">{words.title}</AlertDialogTitle>
        <AlertDialogDescription>{words.body}</AlertDialogDescription>
        {/* Reconnect is the lighter way when only the app password changed. */}
        {account.state !== 'disconnected' ? <p className="text-body text-ink-secondary">{words.tip}</p> : null}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{words.keep}</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={onConfirm}>
          {words.confirm}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

/** One social account: its network's mark, its @name and name, its state, and the buttons that act on it. */
function AccountRow({ account, canConnect, busy, onReconnect, onDisconnect }: { account: SocialAccount; canConnect: boolean; busy: boolean; onReconnect: () => void; onDisconnect: () => void }) {
  const words = rowWords(account);
  const network = RULES[account.network].name;
  return (
    <li data-account={account.id} tabIndex={-1} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border-b py-3 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring">
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-ink-secondary">
        <NetworkIcon network={account.network} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 basis-40 flex-col">
        <span className="truncate font-semibold">{`@${account.handle}`}</span>
        <span className="truncate text-xs text-muted-foreground">{account.name ? `${account.name} · ${network}` : network}</span>
        {words.line ? <span className="mt-0.5 text-xs text-ink-secondary">{words.line}</span> : null}
      </span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {words.needsYou ? <Badge variant="needs-you">{words.state}</Badge> : <span className="text-xs text-muted-foreground">{words.state}</span>}
        {words.button && canConnect ? (
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-label={`${words.button} @${account.handle}`} onClick={onReconnect}>
            {words.button}
          </Button>
        ) : null}
        {words.canDisconnect ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`More for @${account.handle}`} className="pointer-coarse:size-11">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* A connected account is reconnected from here: after making a new app password in Bluesky. */}
              {account.state === 'connected' && canConnect ? <DropdownMenuItem onSelect={onReconnect}>Reconnect</DropdownMenuItem> : null}
              <DropdownMenuItem disabled={busy} onSelect={onDisconnect}>
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </span>
    </li>
  );
}

/**
 * The form that connects a Bluesky account, or reconnects one: a handle and an app password. The app password
 * lives only in this form's own state while it is open: it is sent once, never kept in a store or in the
 * browser, never logged, and gone when the form closes. A password that does not have the shape of an app
 * password is taken for the main password and is not sent at all (lib/social-accounts.ts `checkBeforeSending`).
 * A problem shows beside the field it is about, the form stays open and the cursor goes to that field.
 */
function ConnectDialog({
  account,
  owner,
  known,
  onConnected,
  onClose,
  onCloseAutoFocus,
}: {
  /** The social account to reconnect, or null for a new one. */
  account: SocialAccount | null;
  owner: string | null;
  /** Whether the list already holds a social account: then the message says "Reconnected". */
  known: (id: string) => boolean;
  onConnected: (result: Connected, known: boolean) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const kind = formKind(account);
  const words = formWords(kind, account?.handle ?? '');
  const [handle, setHandle] = useState(account?.handle ?? '');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [waiting, setWaiting] = useState(false);
  const handleField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const stepsId = useId();
  const about = problem ? fieldOf(problem) : null;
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

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waiting) return;
    const checked = checkBeforeSending({ handle, appPassword: password });
    if (!checked.ok) return refuse(checked.problem);
    setProblem(null);
    setWaiting(true);
    const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
      connect: (input: { handle: string; appPassword: string }) => connectBluesky(input, owner),
    });
    try {
      const result = await calls.connect({ handle: checked.handle, appPassword: checked.appPassword });
      // The app password has done its one job.
      setPassword('');
      onConnected(result, known(result.account.id));
    } catch (failure) {
      setWaiting(false);
      refuse(failure instanceof ConnectRefused ? failure.problem : 'other');
    }
  };

  const problemSentence = problem ? problemWords(problem, problemHandle) : null;
  const fieldProblem = (field: 'handle' | 'password') =>
    about === field ? (
      <p id={problemId} role="alert" className="mt-1.5 text-body text-not-posted-foreground">
        {problemSentence}
      </p>
    ) : null;

  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : onClose())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        // The cursor starts in the first field to fill: the handle, or the app password when the handle is known.
        // Placed here, when the dialog's fields are on the page: a field's own `autoFocus` does nothing in a dialog.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (account ? passwordField.current : handleField.current)?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold [overflow-wrap:anywhere]">{words.title}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">Sign in with your Bluesky handle and an app password.</DialogDescription>
        </div>
        <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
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
                  className="rounded-sm text-primary underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          <div className="flex flex-col gap-2">
            <MainButton waiting={waiting} waitingWords={CHECKING_WITH_BLUESKY}>
              {words.button}
            </MainButton>
            <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting || undefined} onClick={() => (waiting ? undefined : onClose())}>
              Close
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
