'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { useSyncExternalStore } from 'react';
import { shownName } from './shown-name';
import { socialAccountsNow } from './social-accounts-store';

/**
 * What the frame of every screen needs of social accounts, kept small so no screen loads the rest for it: the
 * banner's words, the addresses that open the connect form, what such an address opens, and the one connect
 * form of the app, which opens over the place the person is in (components/connect-dialog-host.tsx). Plain
 * code with tests (connect-form.test.ts).
 */

/** The place a link to the social accounts screen opens: the list, the connect form, or the form for one account. */
export const SOCIAL_ACCOUNTS = '/social-accounts';
export const connectAddress = () => `${SOCIAL_ACCOUNTS}?connect=1`;
export const reconnectAddress = (id: string) => `${SOCIAL_ACCOUNTS}?reconnect=${encodeURIComponent(id)}`;

/** An expired sign-in can still be repaired after testing ends. A disconnected profile needs a new offer. */
export function connectionClosed(account: Pick<SocialAccount, 'state' | 'network'>, offered: readonly SocialNetwork[]): boolean {
  return account.state === 'disconnected' && !offered.includes(account.network);
}

export function connectionClosedWords(network: SocialNetwork): string {
  return `New ${RULES[network].name} connections are unavailable for this workspace.`;
}

/**
 * The composer's link to connect: "Connect Bluesky" straight to its form when it is the one network offered and
 * has a form here; else "Connect a social account", to the Social accounts screen, which lists every network.
 */
export function connectLinkOf(offered: readonly SocialNetwork[]): { href: string; words: string } {
  const [only] = offered;
  if (offered.length === 1 && only && RULES[only].signIn === 'app-password') return { href: connectAddress(), words: `Connect ${RULES[only].name}` };
  return { href: SOCIAL_ACCOUNTS, words: 'Connect a social account' };
}

// ---------------------------------------------------------------------------------------------------------
// The banner on every screen
// ---------------------------------------------------------------------------------------------------------

export interface BannerWords {
  words: string;
  button: 'Reconnect' | 'See social accounts';
  /** "Reconnect" opens the form for this social account, over the place the person is in. */
  accountId: string | null;
  /** "See social accounts" leads here. */
  href: string | null;
}

/** At most 2 sentences and 1 button: what stopped, and that the posts are on hold (kept, not posted). */
export function bannerFor(accounts: readonly SocialAccount[]): BannerWords | null {
  const waiting = accounts.filter((account) => account.state === 'needs_reconnecting');
  const first = waiting[0];
  if (!first) return null;
  const held = waiting.reduce((sum, account) => sum + account.onHold, 0);
  if (waiting.length === 1) {
    const name = RULES[first.network].name;
    const words =
      held === 0
        ? `${name} (${shownName(first)}) needs reconnecting.`
        : held === 1
          ? `${name} (${shownName(first)}) needs reconnecting. 1 post is on hold.`
          : `${name} (${shownName(first)}) needs reconnecting. ${held} posts are on hold.`;
    return { words, button: 'Reconnect', accountId: first.id, href: null };
  }
  const words =
    held === 0
      ? `${waiting.length} social accounts need reconnecting.`
      : held === 1
        ? `${waiting.length} social accounts need reconnecting. 1 post is on hold.`
        : `${waiting.length} social accounts need reconnecting. ${held} posts are on hold.`;
  return { words, button: 'See social accounts', accountId: null, href: SOCIAL_ACCOUNTS };
}

/** The banner is not shown on the Social accounts screen: its rows already say it and carry the button. */
export function bannerShownAt(path: string | null): boolean {
  return path !== SOCIAL_ACCOUNTS;
}

// ---------------------------------------------------------------------------------------------------------
// What an address opens
// ---------------------------------------------------------------------------------------------------------

/**
 * What `?reconnect=<id>` or `?connect=1` opens once the social accounts are read. The person's own account, in
 * any state, opens the form for it (Reconnect, or Connect again). An id the list does not hold opens nothing.
 * Where social accounts are turned off, nothing opens. `clear`: the address named a form, and is put back to the
 * place's own, so closing the form, a reload or Back do not open it again.
 */
export function formAsked(
  asked: { reconnect: string | null; connect: string | null },
  accounts: readonly Pick<SocialAccount, 'id'>[],
  turnedOn: boolean,
): { open: { accountId: string | null } | null; clear: boolean } {
  if (asked.reconnect === null && !asked.connect) return { open: null, clear: false };
  if (!turnedOn) return { open: null, clear: true };
  if (asked.reconnect !== null) return { open: accounts.some((account) => account.id === asked.reconnect) ? { accountId: asked.reconnect } : null, clear: true };
  return { open: { accountId: null }, clear: true };
}

// ---------------------------------------------------------------------------------------------------------
// The one connect form
// ---------------------------------------------------------------------------------------------------------

export interface OpenForm {
  /** The social account to reconnect or connect again; null for a new one. */
  accountId: string | null;
  /** The network whose form it is: an app password (Bluesky), or an address (Mastodon). */
  network: SocialNetwork;
  /** What had the keyboard when the form opened: it gets it back when the form closes without a connect. */
  opener: HTMLElement | null;
  /** Counts the openings, so each one is a form of its own. */
  turn: number;
}

let open: OpenForm | null = null;
let turns = 0;
const listeners = new Set<() => void>();

function set(next: OpenForm | null): void {
  open = next;
  for (const listener of listeners) listener();
}

/**
 * Opens the connect form over the place the person is in. One form at a time: a second ask while one is open
 * does nothing. A network that signs people in on its own page (LinkedIn) has no form here: the press goes
 * straight to that page, and comes back to the place the person is in (lib/network-sign-in-go.ts). A network
 * connected by address (Mastodon) asks the address once; its reconnect already knows it, and goes straight there.
 * `network`: for a new account; a reconnect takes the account's own.
 */
export function openConnectForm(accountId: string | null, network: SocialNetwork = 'bluesky'): void {
  const target = (accountId ? socialAccountsNow().accounts.find((account) => account.id === accountId)?.network : undefined) ?? network;
  const signIn = RULES[target].signIn;
  // A new Discord channel opens its box first: Discord's page asks for steps the person must know before going.
  const goesStraight = signIn === 'network-page' ? accountId !== null || target !== 'discord' : signIn === 'network-page-by-address' && accountId !== null;
  if (goesStraight) {
    void import('./network-sign-in-go').then(
      (module) => module.goToNetworkSignIn(target, accountId),
      () => void import('./toasts').then((toasts) => toasts.failureToast(`Builtiz couldn't open ${RULES[target].name}. Nothing changed. Try again in 1 minute.`)),
    );
    return;
  }
  if (open) return;
  const active = typeof document === 'undefined' ? null : document.activeElement;
  // Pressed among the networks over the post: they give way to the form, and the form later gives the keyboard back
  // to what opened them (the composer's Connect button), as the tile pressed is gone by then.
  const opener = picking ? picking.opener : active && active instanceof HTMLElement && active !== document.body ? active : null;
  turns += 1;
  if (picking) setPicking(null);
  set({ accountId, network: target, opener, turn: turns });
}

export function closeConnectForm(): void {
  if (open) set(null);
}

export const readFormForTest = (): OpenForm | null => open;

// ---------------------------------------------------------------------------------------------------------
// The networks to connect, over the place the person is in
// ---------------------------------------------------------------------------------------------------------

/** The networks to connect, open over the post (components/network-picker.tsx): the person never leaves their post. */
export interface OpenPicker {
  /** What had the keyboard when the networks opened. */
  opener: HTMLElement | null;
  turn: number;
}

let picking: OpenPicker | null = null;
const pickerListeners = new Set<() => void>();

function setPicking(next: OpenPicker | null): void {
  picking = next;
  for (const listener of pickerListeners) listener();
}

/**
 * Opens the tiles of every network this copy offers over the place the person is in, as the Social accounts screen
 * lists them. A tile opens its form over the same place (`openConnectForm`, which closes these), or leaves for the
 * network's own page and comes back to it (lib/network-sign-in-go.ts).
 */
export function openNetworkPicker(): void {
  if (picking || open) return;
  const active = typeof document === 'undefined' ? null : document.activeElement;
  turns += 1;
  setPicking({ opener: active && active instanceof HTMLElement && active !== document.body ? active : null, turn: turns });
}

export function closeNetworkPicker(): void {
  if (picking) setPicking(null);
}

export const readPickerForTest = (): OpenPicker | null => picking;

export function useNetworkPicker(): OpenPicker | null {
  return useSyncExternalStore(
    (listener) => {
      pickerListeners.add(listener);
      return () => pickerListeners.delete(listener);
    },
    () => picking,
    () => null,
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useConnectForm(): OpenForm | null {
  return useSyncExternalStore(subscribe, () => open, () => null);
}
