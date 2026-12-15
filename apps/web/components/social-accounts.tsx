'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Ellipsis } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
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
import { askName, namedByPerson } from '../lib/account-name';
import { refreshCalendar } from '../lib/calendar-store';
import { formAsked, openConnectForm } from '../lib/connect-form';
import { ownedBy } from '../lib/owned-work';
import { refreshPostLists, scheduledInMemory } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import { DISCONNECT_FAILED, disconnectedAction, disconnectedWords, disconnectQuestion, NOT_TURNED_ON, postsAtDisconnect, rowWords, SOCIAL_ACCOUNTS, TEST_POSTS_FAILED, testNetworkNotice } from '../lib/social-accounts';
import { shownName } from '../lib/shown-name';
import { legalLinks } from '../lib/legal-links';
import { CONNECT_NOTE, connectButtonName, INSTAGRAM_NOTE, privateOnlyNote, endsSoon, leavingWords, signsInOnItsPage, untilWords } from '../lib/network-sign-in';
import { useLeaving, useLeavingTo } from '../lib/network-sign-in-go';
import { useTimeZone } from '../lib/time-zone';
import { disconnectSocialAccount, isGone, moveTestNetworkPosts } from '../lib/social-accounts-api';
import { loadSocialAccounts, socialAccountDisconnected, testNetworkPostsMoved, useSocialAccounts } from '../lib/social-accounts-store';
import { movedWithUndo } from '../lib/social-post-actions';
import { failureToast, say } from '../lib/toasts';
import { AccountPicture } from './account-picture';
import { NetworkIcon } from './network-mark';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { Section } from './section';
import { TopBar } from './top-bar';

/** The site's privacy policy, linked beside YouTube's terms where a person connects it (none on a self-hosted copy). */
const legal = legalLinks();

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
  const list = useRef<HTMLUListElement>(null);
  const { status, accounts, turnedOn, offered, onTestNetwork, privateOnly } = social;
  const zone = useTimeZone().shown;
  const leaving = useLeaving();
  const leavingTo = useLeavingTo();

  // The count of posts on the test network changes elsewhere (a post is scheduled or posted): this screen reads
  // the list once more, behind what it shows, each time it is opened.
  const statusAtOpen = useRef(status);
  useEffect(() => {
    if (statusAtOpen.current === 'ready') loadSocialAccounts(true);
  }, []);

  // A link opens this place with the form for one account (`?reconnect=<id>`) or for a new one (`?connect=1`).
  // What it opens is plain code (lib/connect-form.ts `formAsked`). The address is then put back to the place's
  // own, so closing the form, a reload or Back do not open it again.
  const reconnect = params.get('reconnect');
  const connect = params.get('connect');
  useEffect(() => {
    if (status !== 'ready') return;
    const asked = formAsked({ reconnect, connect }, accounts, turnedOn);
    const target = asked.open?.accountId ? accounts.find((account) => account.id === asked.open?.accountId) : undefined;
    // A link never sends the person off to another site by itself: for LinkedIn the row's own Reconnect takes the keyboard.
    if (target && signsInOnItsPage(target.network)) {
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

  /**
   * A tile per network this copy can connect: its mark and name, and "Channel" under a network where Builtiz posts to
   * a place (Discord). What each network asks is in its own form, or said once under all of them (`CONNECT_NOTE`).
   */
  const networks = (
    // 3 tiles across, 4 once the card is wide enough: the card's own width decides, not the window's.
    <div className="@container/networks">
      <ul className="grid grid-cols-3 gap-2 @min-[440px]/networks:grid-cols-4">
        {offered.map((network: SocialNetwork) => {
          const going = leavingTo === network;
          const { name, place } = RULES[network];
          return (
            <li key={network} className="flex">
              <Button
                variant="outline"
                className="h-auto min-h-19 w-full flex-col justify-start gap-1.5 px-2 py-3 text-center whitespace-normal aria-disabled:cursor-wait aria-disabled:opacity-60"
                aria-label={going ? leavingWords(network) : connectButtonName(network, accounts.some((account) => account.network === network))}
                aria-disabled={leaving || undefined}
                // While the browser leaves for one network, the others wait: no form opens over a page that is going.
                onClick={() => (leaving ? undefined : openConnectForm(null, network))}
              >
                <NetworkIcon network={network} className="size-5" />
                <span className="font-semibold">{going ? leavingWords(network) : name}</span>
                {place && !going ? <span className="text-xs text-muted-foreground">{`${place[0]!.toUpperCase()}${place.slice(1)}`}</span> : null}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <>
      {/* No orange button here: each network's own Connect is in the list below, and none is the one main action. */}
      <TopBar title="Social accounts" />
      <div className="flex w-full max-w-column flex-col gap-3">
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
            <EmptyState title="No social account connected yet">
              <p>{turnedOn ? 'Connect one so Builtiz can post there. You can write first.' : 'You can write and schedule posts. They will not appear anywhere.'}</p>
            </EmptyState>
          ) : null}
          {status === 'ready' && accounts.length > 0 ? (
            <ul ref={list} tabIndex={-1} data-accounts-list aria-label="Your social accounts" className="rounded-2xl px-4 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-[22px]">
              {accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  canConnect={turnedOn}
                  busy={busy}
                  zone={zone}
                  leaving={leaving}
                  onReconnect={() => openConnectForm(account.id)}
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
            <div className="flex flex-col gap-3 px-4 py-4 sm:px-[22px]">
              <h2 id="connect-networks" className="text-sm font-semibold">{accounts.length === 0 ? 'Connect a social account' : 'Connect another'}</h2>
              {networks}
              <p className="text-xs text-ink-secondary">{CONNECT_NOTE}</p>
              {offered.includes('instagram') ? (
                <p data-network-note="Instagram" className="text-xs text-ink-secondary">
                  {INSTAGRAM_NOTE}
                </p>
              ) : null}
              {/* YouTube's Developer Policies, III.A.1: the terms a person agrees to, linked where they connect (14 Dec 2026). */}
              {offered.includes('youtube') ? (
                <p data-network-note="YouTube" className="text-xs text-ink-secondary">
                  {'Connecting YouTube means you agree to the '}
                  <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                    YouTube Terms of Service
                  </a>
                  .
                  {legal ? (
                    <>
                      {' What Builtiz keeps from YouTube is in Builtiz’s '}
                      <a href={`${legal.privacy}#youtube`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                        privacy policy
                      </a>
                      .
                    </>
                  ) : null}
                </p>
              ) : null}
              {privateOnly
                .filter((network) => offered.includes(network))
                .map((network) => (
                  <p key={network} className="text-xs text-ink-secondary">
                    {privateOnlyNote(network)}
                  </p>
                ))}
            </div>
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
          <a href={words.link.href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className="self-start rounded-sm text-body text-link underline-offset-2 outline-none underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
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
function AccountRow({ account, canConnect, busy, zone, leaving, onReconnect, onDisconnect }: { account: SocialAccount; canConnect: boolean; busy: boolean; zone: string; leaving: boolean; onReconnect: () => void; onDisconnect: () => void }) {
  const going = leaving && signsInOnItsPage(account.network);
  const now = Date.now();
  const soon = endsSoon(account, now);
  // A sign-in that ends on a date (LinkedIn's) says until when, and from 7 days before asks for a reconnect.
  const words = soon ? { ...rowWords(account), state: 'Reconnect soon', needsYou: false, button: 'Reconnect' as const } : rowWords(account);
  const until = untilWords(account, zone, now);
  const line = words.line ?? until;
  const network = RULES[account.network].name;
  // LinkedIn names the person, and has no @name: the line under says which kind of account it is. A private Telegram
  // channel or group has no @name either: it is named by its title, and the line says it is private. A Discord channel
  // is a place the person named: the line says it is a channel.
  const place = RULES[account.network].place;
  const kind = place
    ? `${network} · ${place[0]!.toUpperCase()}${place.slice(1)}`
    : account.handle
    ? account.name
      ? `${account.name} · ${network}`
      : network
    : account.network === 'telegram'
      ? `${network} · Private`
      : `${network} · Personal profile`;
  return (
    <li data-account={account.id} tabIndex={-1} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border-b py-3 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring">
      <AccountPicture network={account.network} avatarUrl={account.avatarUrl} size="row" />
      <span className="flex min-w-0 flex-1 basis-40 flex-col">
        <span className="truncate font-semibold" title={shownName(account)}>{shownName(account)}</span>
        <span className="truncate text-xs text-muted-foreground" title={kind}>{kind}</span>
        {line ? <span className="mt-0.5 text-xs text-ink-secondary">{line}</span> : null}
      </span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <Badge variant={words.needsYou || soon ? 'needs-you' : account.state === 'connected' ? 'posted' : 'secondary'}>{words.state}</Badge>
        {words.button && canConnect ? (
          <Button variant="secondary" size="sm" data-reconnect className="pointer-coarse:h-11" aria-disabled={going || undefined} aria-label={going ? leavingWords(account.network) : `${words.button} ${shownName(account)}`} onClick={onReconnect}>
            {going ? leavingWords(account.network) : words.button}
          </Button>
        ) : null}
        {words.canDisconnect ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" data-account-menu aria-label={`More for ${shownName(account)}`} className="pointer-coarse:size-11">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* A connected account is reconnected from here: after making a new app password in Bluesky. */}
              {account.state === 'connected' && canConnect && !soon ? <DropdownMenuItem onSelect={onReconnect}>Reconnect</DropdownMenuItem> : null}
              {/* A channel the network does not name (Discord): the person names it, and renames it here. */}
              {namedByPerson(account.network) && account.state !== 'disconnected' ? (
                <DropdownMenuItem onSelect={() => askName(account, !account.name)}>{account.name ? 'Rename' : 'Name it'}</DropdownMenuItem>
              ) : null}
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
