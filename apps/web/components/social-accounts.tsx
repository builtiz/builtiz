'use client';

import type { Assistant, PostPage, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { ArrowUpRight, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { listAssistants } from '../lib/assistants';
import { assistantAccountAccess, assistantAccountAccessHref, networkAccountAccess, socialAccountAccessHref, verifiedNetworkAccess } from '../lib/social-account-access';
import { askName, namedByPerson } from '../lib/account-name';
import { refreshCalendar } from '../lib/calendar-store';
import { connectionClosed, connectionClosedWords, formAsked, openConnectForm } from '../lib/connect-form';
import { ownedBy } from '../lib/owned-work';
import { refreshPostLists, scheduledInMemory } from '../lib/posts-store';
import { readOnReturn } from '../lib/read-on-return';
import { listPosts } from '../lib/posts-api';
import { upcomingForAccount } from '../lib/dashboard-actions';
import { useNow } from '../lib/use-now';
import { theSession } from '../lib/session-store';
import { DISCONNECT_FAILED, disconnectedAction, disconnectedWords, disconnectQuestion, NOT_TURNED_ON, postsAtDisconnect, rowWords, SOCIAL_ACCOUNTS, TEST_POSTS_FAILED, testNetworkNotice } from '../lib/social-accounts';
import { canCheckProfile, socialProfileHref, recentPostHref } from '../lib/social-profile';
import { shownName } from '../lib/shown-name';
import { endsSoon, leavingWords, readReturn, signsInOnItsPage, untilWords } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { useTimeZone } from '../lib/time-zone';
import { disconnectSocialAccount, isGone, moveTestNetworkPosts } from '../lib/social-accounts-api';
import { cancelProfileNavigation, canRefreshPhoto, loadSocialAccounts, openCheckedProfile, refreshSocialAccountPhoto, settleSocialAccountPhoto, socialAccountDisconnected, testNetworkPostsMoved, useSocialAccounts } from '../lib/social-accounts-store';
import { movedWithUndo } from '../lib/social-post-actions';
import { failureToast, say } from '../lib/toasts';
import { AccountPicture } from './account-picture';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { Section, SectionBody, SectionHeader } from './section';
import { TopBar } from './top-bar';
import { NetworkTiles } from './network-tiles';

/**
 * The Social accounts place: the accounts Builtiz posts to, one row each, and under them one row per network to
 * connect another. "Connect Bluesky" opens its form (components/connect-dialog-host.tsx); "Connect LinkedIn" goes
 * to LinkedIn's own page and comes back here (lib/network-sign-in-go.ts). What every row, message and question says is plain code
 * (lib/social-accounts.ts); the list is the one in memory (lib/social-accounts-store.ts).
 */
export function SocialAccountsScreen() {
  const social = useSocialAccounts();
  const router = useRouter();
  const params = useSearchParams();
  // Everything this screen sends belongs to the account that opened it.
  const [owner] = useState(() => theSession().account());
  const [asking, setAsking] = useState<{ account: SocialAccount; scheduled: number | null | 'on_hold' } | null>(null);
  /** True once the question was answered with Disconnect: the keyboard then goes to the list, not back to the row. */
  const confirmed = useRef(false);
  /** The account the question is about, kept while the question closes. */
  const askedFor = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reconnectUnavailable, setReconnectUnavailable] = useState(false);
  const [upcoming, setUpcoming] = useState<PostPage | null>(null);
  const now = useNow();
  const list = useRef<HTMLUListElement>(null);
  const { status, accounts, turnedOn, onTestNetwork } = social;
  const zone = useTimeZone().shown;
  const leaving = useLeaving();
  const returned = readReturn(params.toString());
  const requestedAccess = returned ? null : params.get('access');
  const accessAccount = accounts.find((account) => account.id === requestedAccess && account.state !== 'disconnected');
  const accessId = accessAccount?.id;
  useEffect(() => {
    if (!accessId) return;
    list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(accessId)}"] [data-access-heading]`)?.focus();
  }, [accessId]);
  const toggleAccess = (id: string) => {
    const opened = id === accessId;
    if (opened) {
      router.replace(SOCIAL_ACCOUNTS, { scroll: false });
      list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(id)}"] [data-access-toggle]`)?.focus();
    } else {
      router.replace(socialAccountAccessHref(id), { scroll: false });
    }
  };

  // The count of posts on the test network changes elsewhere (a post is scheduled or posted): this screen reads
  // the list once more, behind what it shows, each time it is opened.
  const statusAtOpen = useRef(status);
  useEffect(() => {
    if (statusAtOpen.current === 'ready') loadSocialAccounts(true);
  }, []);

  // A link opens this place with the form for one account (`?reconnect=<id>`) or for a new one (`?connect=1`).
  // What it opens is plain code (lib/connect-form.ts `formAsked`). The address is then put back to the place's
  // own, so closing the form, a reload or Back do not open it again.
  const reconnect = returned ? null : params.get('reconnect');
  const connect = returned ? null : params.get('connect');
  useEffect(() => {
    if (status !== 'ready') return;
    const asked = formAsked({ reconnect, connect }, accounts, turnedOn);
    if (reconnect !== null) setReconnectUnavailable(turnedOn && asked.open === null);
    const target = asked.open?.accountId ? accounts.find((account) => account.id === asked.open?.accountId) : undefined;
    // A link never sends the person off to another site by itself: for LinkedIn the row's own Reconnect takes the keyboard.
    if (target && connectionClosed(target, social.offered)) {
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(target.id)}"]`)?.focus());
    } else if (target && signsInOnItsPage(target.network)) {
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(target.id)}"] [data-reconnect]`)?.focus());
    } else if (asked.open) openConnectForm(asked.open.accountId);
    if (asked.clear) router.replace(SOCIAL_ACCOUNTS, { scroll: false });
    // Only when the address asks: the accounts are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reconnect, connect, status]);

  const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    disconnect: (id: string) => disconnectSocialAccount(id, owner),
    moveTestPosts: (id: string) => moveTestNetworkPosts(id, owner),
  });

  /** Posts went on hold or were scheduled again: the lists and the Calendar in memory show it the next time they are seen. */
  const postsChanged = () => {
    refreshPostLists();
    refreshCalendar();
  };

  const disconnect = async (account: SocialAccount) => {
    if (busy) return;
    confirmed.current = true;
    setBusy(true);
    try {
      // An API from before `accessEnded` answers none: read as ended, as it was then.
      const { onHold, accessEnded = true } = await calls.disconnect(account.id);
      socialAccountDisconnected(account.id, onHold);
      postsChanged();
      const removeAt = disconnectedAction(account.network, accessEnded);
      // Access possibly still open at the network: not a success, and it stays until the person closes it.
      say(disconnectedWords(shownName(account), onHold, account.network, accessEnded), {
        tone: removeAt ? 'failed' : 'worked',
        ...(removeAt ? { action: { label: removeAt.label, onClick: () => window.open(removeAt.href, '_blank', 'noopener,noreferrer') } } : {}),
      });
    } catch (problem) {
      // Already gone (disconnected in another tab): the list is read again, and says so by itself.
      if (isGone(problem)) loadSocialAccounts(true);
      failureToast(isGone(problem) ? 'This social account was already disconnected. Nothing was changed.' : DISCONNECT_FAILED);
    }
    setBusy(false);
    // The pressed row may be gone: the keyboard's place moves to the list, not to the top of the page.
    requestAnimationFrame(() => list.current?.focus());
  };

  // Read one page of future deliveries for all accounts together. Unknown totals stay unknown.
  useEffect(() => {
    if (!owner || status !== 'ready' || accounts.length === 0) {
      setUpcoming(null);
      return;
    }
    let generation = 0;
    const load = () => {
      const mine = ++generation;
      setUpcoming(null);
      void listPosts('scheduled', null, owner).then(
        (answer) => { if (mine === generation && theSession().stillSignedInAs(owner)) setUpcoming(answer); },
        () => { if (mine === generation) setUpcoming(null); },
      );
    };
    load();
    const stop = readOnReturn({ window, document }, load);
    return () => { ++generation; stop(); };
  }, [owner, status, accounts, onTestNetwork]);

  const notice = status === 'ready' ? testNetworkNotice(accounts, onTestNetwork) : null;
  const moveTestPosts = async () => {
    if (busy || !notice) return;
    const to = accounts.find((account) => account.id === notice.accountId);
    if (!to) return;
    setBusy(true);
    try {
      const moved = await calls.moveTestPosts(to.id);
      testNetworkPostsMoved();
      postsChanged();
      // The message, with Undo for 30 seconds: it puts back exactly the posts this move answered (lib/test-posts-undo.ts).
      movedWithUndo(moved, to, owner);
    } catch {
      failureToast(TEST_POSTS_FAILED);
    }
    setBusy(false);
    requestAnimationFrame(() => list.current?.focus());
  };

  return (
    <>
      {/* No orange button here: each network's own Connect is in the list below, and none is the one main action. */}
      <TopBar title="Social accounts" illustration="accounts" wide={status === 'ready' && turnedOn} />
      <div className={`grid w-full grid-cols-1 items-start gap-4 [&>*]:col-span-full ${status === 'ready' && turnedOn ? 'max-w-column xl:max-w-accounts xl:grid-cols-[minmax(0,1fr)_var(--container-card)] xl:[&>section]:col-span-1' : 'max-w-column'}`}>
        {status === 'ready' && !turnedOn ? (
          <Notice tone="note" role="status">
            {NOT_TURNED_ON}
          </Notice>
        ) : null}
        {status === 'ready' && requestedAccess && !accessAccount ? (
          <Notice tone="note" role="status">This social account isn’t available. Choose a connected account below to view its permissions.</Notice>
        ) : null}
        {status === 'ready' && reconnectUnavailable ? (
          <Notice tone="note" role="status">This reconnect link no longer points to one of your social accounts. Choose an account below or connect another.</Notice>
        ) : null}
        {notice ? (
          <Notice
            role="status"
            actions={
              <Button variant="outline" size="sm" aria-disabled={busy || undefined} className="max-w-full pointer-coarse:h-11" onClick={() => { cancelProfileNavigation(owner); void moveTestPosts(); }}>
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
                  <Skeleton className="size-9 rounded-full" />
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
              title="Builtiz couldn't read your social accounts"
              action={
                <Button variant="secondary" onClick={() => loadSocialAccounts()}>
                  Try again
                </Button>
              }
            >
              <p>Nothing was changed. Check your internet, then try again.</p>
            </EmptyState>
          ) : null}
          {status === 'ready' && accounts.length === 0 ? (
            <EmptyState title="No accounts connected">
              <p>{turnedOn ? 'Choose a network to connect your first account. You can write drafts anytime.' : 'You can write and schedule posts. They will not appear anywhere.'}</p>
            </EmptyState>
          ) : null}
          {status === 'ready' && accounts.length > 0 ? (
            <SectionHeader title="Your accounts">
              <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums">{accounts.length}</span>
            </SectionHeader>
          ) : null}
          {status === 'ready' && accounts.length > 0 ? (
            <ul ref={list} tabIndex={-1} data-accounts-list aria-label="Your social accounts" className="divide-y divide-input rounded-2xl px-4 py-1 sm:px-[22px]">
              {accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  accessOpen={accessId === account.id}
                  onToggleAccess={() => toggleAccess(account.id)}
                  owner={owner}
                  upcoming={upcomingForAccount(account, upcoming, now)}
                  canConnect={turnedOn && !connectionClosed(account, social.offered)}
                  busy={busy}
                  zone={zone}
                  leaving={leaving}
                  onReconnect={() => {
                    cancelProfileNavigation(owner);
                    setReconnectUnavailable(false);
                    openConnectForm(account.id);
                  }}
                  onDisconnect={() => {
                    confirmed.current = false;
                    askedFor.current = account.id;
                    setAsking({ account, scheduled: postsAtDisconnect(account, scheduledInMemory(), Date.now()) });
                  }}
                />
              ))}
            </ul>
          ) : null}
        </Section>
        {status === 'ready' && turnedOn ? (
          <Section aria-labelledby="connect-networks">
            <SectionHeader titleId="connect-networks" title={accounts.length === 0 ? 'Connect a social account' : 'Connect another'} />
            <SectionBody className="py-3 sm:px-[22px]" onClickCapture={() => cancelProfileNavigation(owner)}>
              <NetworkTiles />
            </SectionBody>
          </Section>
        ) : null}
      </div>

      <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // After Escape or "Keep connected" ("Keep it") the keyboard goes back to that row's "…" button, which opened the
            // question through its menu. After Disconnect the row may be gone: the list takes it (`disconnect`).
            const id = askedFor.current;
            const back = !confirmed.current && id ? list.current?.querySelector<HTMLElement>(`[data-account="${CSS.escape(id)}"] [data-account-menu]`) : null;
            if (!back) return;
            event.preventDefault();
            back.focus();
          }}
        >
          {asking ? <DisconnectQuestion account={asking.account} scheduled={asking.scheduled} onConfirm={() => void disconnect(asking.account)} /> : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The question before a disconnect, which Builtiz cannot undo: the sign-in is deleted (docs/ui-copy.md, Confirmation). */
function DisconnectQuestion({ account, scheduled, onConfirm }: { account: SocialAccount; scheduled: number | null | 'on_hold'; onConfirm: () => void }) {
  const words = disconnectQuestion(account, scheduled);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="[overflow-wrap:anywhere]">{words.title}</AlertDialogTitle>
        <AlertDialogDescription>{words.body}</AlertDialogDescription>
        {/* Reconnect is the lighter way when only the app password changed. */}
        {account.state !== 'disconnected' ? <p className="text-body text-ink-secondary">{words.tip}</p> : null}
        {/* LinkedIn's own page, where Builtiz can be removed on LinkedIn too. */}
        {words.link ? (
          <a href={words.link.href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className="self-start rounded-sm text-body text-link underline-offset-2 underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {words.link.label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel className="pointer-coarse:h-11">{words.keep}</AlertDialogCancel>
        <AlertDialogAction variant="destructive" className="pointer-coarse:h-11" onClick={onConfirm}>
          {words.confirm}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

/** One social account: its network's mark, its @name and name, its state, and the buttons that act on it. */
function AccountRow({ accessOpen, onToggleAccess, account, owner, upcoming, canConnect, busy, zone, leaving, onReconnect, onDisconnect }: {
  accessOpen: boolean;
  onToggleAccess: () => void;
  account: SocialAccount;
  owner: string | null;
  upcoming: ReturnType<typeof upcomingForAccount>;
  canConnect: boolean;
  busy: boolean;
  zone: string;
  leaving: boolean;
  onReconnect: () => void;
  onDisconnect: () => void;
}) {
  const [checkingProfile, setCheckingProfile] = useState(false);
  const profileAttempt = useRef<AbortController | null>(null);
  useEffect(() => () => profileAttempt.current?.abort(), []);

  async function openProfile() {
    if (profileAttempt.current || busy || !theSession().stillSignedInAs(owner)) return;
    const attempt = new AbortController();
    profileAttempt.current = attempt;
    setCheckingProfile(true);
    try {
      const result = await openCheckedProfile(account, owner, attempt.signal, (address) => {
        if (!theSession().stillSignedInAs(owner)) return;
        const link = document.createElement('a');
        link.href = address;
        link.target = '_self';
        link.rel = 'noreferrer noopener';
        link.referrerPolicy = 'no-referrer';
        link.click();
      });
      if (attempt.signal.aborted || !theSession().stillSignedInAs(owner)) return;
      if (result === 'reconnect') failureToast('Reconnect this account to confirm its profile.');
      if (result === 'failed') failureToast('Builtiz could not confirm this profile. Try again later, or reconnect if your username changed.');
    } finally {
      profileAttempt.current = null;
      if (!attempt.signal.aborted) setCheckingProfile(false);
    }
  }

  const [refreshing, setRefreshing] = useState(false);
  const [imageRetry, setImageRetry] = useState<{ address: string; attempt: number; row: SocialAccount } | null>(null);
  const retry = imageRetry?.row === account ? imageRetry : null;
  async function refreshPhoto() {
    if (refreshing || busy || !theSession().stillSignedInAs(owner)) return;
    setRefreshing(true);
    try {
      const result = await refreshSocialAccountPhoto(account, owner);
      if (!theSession().stillSignedInAs(owner)) return;
      switch (result.kind) {
        case 'updated':
        case 'retry_image':
          setImageRetry((before) => ({ address: result.address, attempt: (before?.attempt ?? 0) + 1, row: result.row }));
          break;
        case 'limited':
          say(result.minutes === 1
            ? 'You can refresh this photo again in 1 minute.'
            : `You can refresh this photo again in ${result.minutes} minutes.`);
          break;
        case 'missing':
          say('This account has no profile photo.');
          break;
        case 'failed':
          failureToast(account.network === 'tiktok'
            ? 'Builtiz could not refresh this photo. If your TikTok username changed, reconnect this account. Otherwise, try again later.'
            : 'Builtiz could not refresh this photo. Try again later.');
          break;
      }
    } finally {
      setRefreshing(false);
    }
  }

  const accessPanelId = useId();
  const verified = verifiedNetworkAccess(account);
  const going = leaving && signsInOnItsPage(account.network);
  const now = Date.now();
  const soon = endsSoon(account, now);
  // A sign-in that ends on a date (LinkedIn's) says until when, and from 7 days before asks for a reconnect.
  const words = soon ? { ...rowWords(account), state: 'Reconnect soon', needsYou: false, button: 'Reconnect' as const } : rowWords(account);
  const until = untilWords(account, zone, now);
  const line = !canConnect && account.state === 'disconnected' ? connectionClosedWords(account.network) : words.line ?? until;
  const { name: network, removeAccessAt } = RULES[account.network];
  const profile = socialProfileHref(account);
  const linkedChannel = account.network === 'discord' && profile !== null;
  const recentPost = recentPostHref(account);
  const name = shownName(account);
  // LinkedIn names the person, and has no @name: the line under says which kind of account it is. A private Telegram
  // channel or group has no @name either: it is named by its title, and the line says it is private. A Discord channel
  // is a place the person named: the line says it is a channel.
  const place = RULES[account.network].place;
  const kind = place
    ? `${network} · ${place[0]!.toUpperCase()}${place.slice(1)}`
    : account.handle
    ? account.name && account.name !== account.handle
      ? `${network} · ${account.name}`
      : network
    : account.network === 'telegram'
      ? `${network} · Private`
      : `${network} · Personal profile`;
  return (
    <li data-account={account.id} tabIndex={-1} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <div className="relative flex min-w-0 flex-1 basis-52 items-start gap-3 pointer-coarse:min-h-11">
        <AccountPicture
          key={retry?.attempt ?? 0}
          network={account.network}
          avatarUrl={account.avatarUrl}
          size="row"
          onRetrySettled={retry ? (loaded) => {
            if (!theSession().stillSignedInAs(owner)) return;
            if (!settleSocialAccountPhoto(retry.row, owner, retry.address, loaded)) return;
            if (loaded) say('Photo loaded.', { tone: 'worked' });
            else failureToast('This photo could not load. Try again later.');
          } : undefined}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {profile ? (
            <a
              href={profile}
              onClick={() => cancelProfileNavigation(owner)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={linkedChannel ? `${name} Discord · Open channel in a new tab` : `Open ${name} on ${network} in a new tab`}
              title={`Open ${name} on ${network}`}
              className={linkedChannel
                ? 'flex w-fit max-w-full flex-col after:absolute after:inset-0 hover:text-link'
                : 'flex w-fit max-w-full items-center gap-1 underline-offset-2 after:absolute after:inset-0 hover:text-link hover:underline'}
            >
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{name}</span>
              {linkedChannel ? (
                <span className="inline-flex items-center gap-1 text-sm text-link underline underline-offset-2 hover:decoration-2">
                  Discord · Open channel <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
                </span>
              ) : (
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
            </a>
          ) : canCheckProfile(account) && canConnect ? (
            <button
              type="button"
              aria-label={checkingProfile ? `Checking ${name} on ${network}` : `Open ${name} on ${network}`}
              aria-busy={checkingProfile}
              aria-disabled={checkingProfile || busy}
              className="flex min-w-0 w-fit max-w-full items-center gap-1 text-left font-semibold underline-offset-2 hover:text-link hover:underline pointer-coarse:min-h-11"
              onClick={() => void openProfile()}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{checkingProfile ? 'Checking profile…' : name}</span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          ) : (
            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{name}</span>
          )}
          {!linkedChannel ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{kind}</span> : null}
          {account.telegramChatTitle ? (
            <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Title in Telegram · {account.telegramChatTitle}</span>
          ) : null}
          {account.network === 'linkedin' && account.state === 'connected' && !profile ? (
            <span className="text-xs text-ink-secondary">You post as yourself. LinkedIn doesn’t share your profile link here.</span>
          ) : null}
          {recentPost ? (
            <a
              href={recentPost}
              onClick={() => cancelProfileNavigation(owner)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open recent post on ${network} for ${name} in a new tab`}
              className="relative inline-flex min-h-6 w-fit items-center gap-1 text-sm text-link underline underline-offset-2 hover:decoration-2 pointer-coarse:min-h-11"
            >
              Open recent post <ArrowUpRight className="size-4" aria-hidden="true" />
            </a>
          ) : null}
          {line ? <span className="mt-0.5 text-xs text-ink-secondary">{line}</span> : null}
          {account.onHold > 0 && line !== (account.onHold === 1 ? '1 post on hold' : `${account.onHold} posts on hold`) && <span className="text-xs text-ink-secondary">{account.onHold} {account.onHold === 1 ? 'post' : 'posts'} on hold</span>}
          {upcoming && (upcoming.href
            ? <Link href={upcoming.href} className="relative z-10 w-fit text-xs font-medium text-link underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center">{upcoming.label}</Link>
            : <span className="text-xs text-ink-secondary">{upcoming.label}</span>)}
        </div>
      </div>
      <span className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
        <Badge variant={words.needsYou || soon ? 'needs-you' : account.state === 'connected' ? 'posted' : 'secondary'}>{words.state}</Badge>
        {words.button && canConnect ? (
          <Button variant="secondary" size="sm" data-reconnect className="h-auto min-h-7 max-w-full py-1 whitespace-normal [overflow-wrap:anywhere] pointer-coarse:min-h-11" aria-disabled={going || undefined} aria-label={going ? leavingWords(account.network) : `${words.button} ${shownName(account)}`} onClick={onReconnect}>
            {going ? leavingWords(account.network) : words.button}
          </Button>
        ) : null}
        {account.state !== 'disconnected' ? (
          <Button variant="ghost" size="sm" data-access-toggle aria-expanded={accessOpen} aria-controls={accessOpen ? accessPanelId : undefined} aria-label={`Permissions for ${name}`} className="pointer-coarse:min-h-11" onClick={onToggleAccess}>
            Permissions
          </Button>
        ) : null}
        {words.canDisconnect ? (
          <DropdownMenu onOpenChange={(open) => { if (open) cancelProfileNavigation(owner); }}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" data-account-menu aria-label={`More for ${shownName(account)}`} className="pointer-coarse:size-11">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* A connected account is reconnected from here: after making a new app password in Bluesky. */}
              {account.state === 'connected' && canConnect && !soon ? <DropdownMenuItem onSelect={onReconnect}>Reconnect</DropdownMenuItem> : null}
              {canConnect && canRefreshPhoto(account) ? (
                <DropdownMenuItem disabled={busy || refreshing} onSelect={() => void refreshPhoto()}>
                  {refreshing ? 'Refreshing photo…' : 'Refresh photo'}
                </DropdownMenuItem>
              ) : null}
              {/* A channel the network does not name (Discord): the person names it, and renames it here. */}
              {namedByPerson(account.network) && account.state !== 'disconnected' ? (
                <DropdownMenuItem onSelect={() => askName(account, !account.name)}>{account.name ? 'Rename' : 'Name it'}</DropdownMenuItem>
              ) : null}
              {account.network === 'telegram' && !account.handle && account.state !== 'disconnected' ? (
                <DropdownMenuItem onSelect={() => askName(account, !account.telegramLabel)}>
                  {account.telegramLabel ? 'Edit private label' : 'Set private label'}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem disabled={busy} onSelect={onDisconnect}>
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </span>
      {accessOpen ? (
        <div id={accessPanelId} className="grid min-w-0 basis-full gap-3 rounded-xl bg-muted p-3 text-sm sm:p-4">
          <h3 data-access-heading tabIndex={-1} className="font-semibold [overflow-wrap:anywhere]">Permissions for {name}</h3>
          <div className="grid gap-1">
            <h4 className="font-medium">{network} access</h4>
            <p className="text-ink-secondary">{networkAccountAccess(account)}</p>
            {account.network === 'telegram' && !account.handle ? (
              <Button variant="outline" size="sm" className="w-fit pointer-coarse:min-h-11" onClick={() => askName(account, !account.telegramLabel)}>
                {account.telegramLabel ? 'Edit private label' : 'Set private label'}
              </Button>
            ) : null}
            {verified.length > 0 ? (
              <ul aria-label="Checked when you connected" className="flex flex-wrap gap-1">
                {verified.map((capability) => <li key={capability}><Badge variant="secondary">{capability}</Badge></li>)}
              </ul>
            ) : null}
            {account.permissions?.destinationOnly ? <p className="text-ink-secondary">Builtiz uses this connection to post to this destination only.</p> : null}
            {account.state === 'connected' && removeAccessAt ? (
              <a href={removeAccessAt} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-link underline underline-offset-2 pointer-coarse:min-h-11">
                Manage access on {network} <ArrowUpRight className="size-4" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
            {canConnect && (account.state !== 'connected' || !removeAccessAt) ? (
              <Button variant="outline" size="sm" aria-disabled={going || undefined} className="mt-1 w-fit max-w-full whitespace-normal pointer-coarse:min-h-11" onClick={onReconnect}>
                {going ? leavingWords(account.network) : account.state === 'connected' ? 'Reconnect to review access' : 'Reconnect account'}
              </Button>
            ) : null}
          </div>
          <div className="grid gap-1">
            <h4 className="font-medium">AI assistant posting</h4>
            {account.network === 'tiktok' ? (
              <p className="text-ink-secondary">AI assistants can prepare TikTok drafts. You post or schedule them in Builtiz.</p>
            ) : (
              <AccountAssistantAccess account={account} owner={owner} />
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function AccountAssistantAccess({ account, owner }: { account: SocialAccount; owner: string | null }) {
  const name = shownName(account);
  const [assistantAccess, setAssistantAccess] = useState<Assistant[] | 'failed' | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let reading = 0;
    let current = true;
    const read = async () => {
      if (!theSession().stillSignedInAs(owner)) return;
      const turn = ++reading;
      const answer = await listAssistants();
      if (current && turn === reading && theSession().stillSignedInAs(owner)) {
        setAssistantAccess(answer.kind === 'ok' ? answer.value : 'failed');
      }
    };
    void read();
    const stop = readOnReturn({ document, window }, () => {
      setAssistantAccess(null);
      void read();
    });
    return () => {
      current = false;
      stop();
    };
  }, [owner, retry]);
  return (
  <>
    {assistantAccess === null ? <p role="status" className="text-ink-secondary">Checking assistant access…</p> : null}
    {assistantAccess === 'failed' ? (
      <p className="text-ink-secondary">Builtiz couldn’t read assistant access. <button type="button" className="text-link underline underline-offset-2" onClick={() => setRetry((value) => value + 1)}>Try again</button></p>
    ) : null}
    {assistantAccess?.length === 0 ? <p className="text-ink-secondary">No AI assistants connected. <Link href="/settings#ai-assistants" className="text-link underline">Connect an AI assistant</Link></p> : null}
    {Array.isArray(assistantAccess) && assistantAccess.length > 0 ? (
      <ul className="grid gap-1">
        {assistantAccess.map((assistant) => (
          <li key={assistant.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {assistant.name} <span className="text-ink-secondary">· {assistant.address}</span>
            </span>
            <span className="text-ink-secondary">{assistantAccountAccess(assistant, account)}</span>
            <Link href={assistantAccountAccessHref(assistant.id, account.id)} aria-label={`Edit ${assistant.name} posting access for ${name}`} className="text-link underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">Edit access</Link>
          </li>
        ))}
      </ul>
    ) : null}
    {Array.isArray(assistantAccess) && assistantAccess.some((assistant) => assistant.canPost && assistant.socialAccountIds.includes(account.id)) ? (
      <p className="text-ink-secondary">An assistant may need to reconnect Builtiz before it can post.</p>
    ) : null}
  </>
  );
}
