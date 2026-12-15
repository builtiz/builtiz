'use client';

import type { PostSummary, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { useSyncExternalStore } from 'react';
import { currentAccount } from './current-account';
import { whenPostsSeen } from './posts-seen';
import { usablePicture, whenPictureFails } from './account-picture';
import { listSocialAccounts, readPictureAgain } from './social-accounts-api';

/**
 * The one list of social accounts in the browser, for the Builtiz account signed in: the Social accounts
 * screen, the banner on every screen and the composer's chip all read it. It is read once per session, then
 * changed row by row (a connect, a disconnect) and read once more behind the row for its counts, and read again
 * when a post is seen on hold for a reason this list does not know yet. An answer asked before a change made
 * here never brings the old row back. It is emptied at sign-out with the other lists (components/session-gate.tsx).
 */
export interface SocialAccountsState {
  /** The Builtiz account this list belongs to. Null before the first read. */
  owner: string | null;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  accounts: SocialAccount[];
  /** False on a copy of Builtiz that cannot keep sign-ins: nothing can be connected there. */
  turnedOn: boolean;
  /** True where this copy of Builtiz keeps images: the composer offers them only then. */
  images: boolean;
  /** True where this copy of Builtiz also takes videos. */
  videos: boolean;
  /** The networks this copy of Builtiz can connect. */
  offered: SocialNetwork[];
  /** The networks that count an account's posts before Schedule (X): the rail asks the API first. */
  counted: SocialNetwork[];
  /** How many scheduled posts go to the test network. */
  onTestNetwork: number;
  /** Networks that post only from a private account, seen only by the person, until they approve Builtiz (TikTok). */
  privateOnly: SocialNetwork[];
}

const start = (): SocialAccountsState => ({ owner: null, status: 'idle', accounts: [], turnedOn: true, images: false, videos: false, offered: ['bluesky'], onTestNetwork: 0, counted: [], privateOnly: [] });
let state: SocialAccountsState = start();
const SERVER_STATE = state;
const listeners = new Set<() => void>();
let asked = 0;
/** What was already asked about (`account:state`), so a post the list never explains is asked about once. */
const askedAbout = new Set<string>();

function set(next: SocialAccountsState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** The list with one row put in: in its own place when it was there, at the end (the newest) when it is new. */
export function withAccount(accounts: readonly SocialAccount[], account: SocialAccount): SocialAccount[] {
  return accounts.some((row) => row.id === account.id) ? accounts.map((row) => (row.id === account.id ? account : row)) : [...accounts, account];
}

/** The list after a disconnect: the row stays, as disconnected, only while it has posts on hold. */
export function afterDisconnect(accounts: readonly SocialAccount[], id: string, onHold: number): SocialAccount[] {
  if (onHold <= 0) return accounts.filter((row) => row.id !== id);
  return accounts.map((row) => (row.id === id ? { ...row, state: 'disconnected', problem: null, onHold } : row));
}

/**
 * Whether posts just read say something this list does not know: one is on hold while its social account is
 * not listed here in the state the post names. Each such case is asked about once (`askedAbout`), so a post
 * the list never explains cannot make it read again and again.
 */
export function needsReading(accounts: readonly Pick<SocialAccount, 'id' | 'state'>[], posts: readonly Pick<PostSummary, 'state' | 'socialAccount'>[], already: Set<string>): boolean {
  let fresh = false;
  for (const post of posts) {
    const named = post.socialAccount;
    if (post.state !== 'on_hold' || !named || named.state === 'connected') continue;
    if (accounts.some((account) => account.id === named.id && account.state === named.state)) continue;
    const key = `${named.id}:${named.state}`;
    if (already.has(key)) continue;
    already.add(key);
    fresh = true;
  }
  return fresh;
}

/** Reads the list. `quiet` keeps what is on screen until the answer is here, and keeps it when nothing answers. */
export function loadSocialAccounts(quiet = false): void {
  const owner = currentAccount();
  const mine = ++asked;
  const keep = quiet && state.status === 'ready' && state.owner === owner;
  if (!keep) set({ ...start(), owner, status: 'loading' });
  listSocialAccounts(owner).then(
    (answer) => {
      // An answer for an account that is no longer the one signed in here is not theirs to see.
      if (mine !== asked || currentAccount() !== owner) return;
      set({ owner, status: 'ready', accounts: answer.accounts, turnedOn: answer.turnedOn, images: answer.images === true, videos: answer.videos === true, offered: answer.offered, onTestNetwork: answer.onTestNetwork, counted: answer.counted, privateOnly: answer.privateOnly ?? [] });
      askAboutPictures();
    },
    () => {
      if (mine !== asked || currentAccount() !== owner) return;
      if (!keep) set({ ...start(), owner, status: 'failed' });
    },
  );
}

/**
 * The list once it is read, for an action that must know where a post goes before it sends anything. Answers
 * null when it could not be read.
 */
export function socialAccountsRead(): Promise<SocialAccountsState | null> {
  if (state.status === 'idle' || state.owner !== currentAccount()) loadSocialAccounts();
  if (state.status === 'failed') loadSocialAccounts();
  return new Promise((resolve) => {
    const settle = () => {
      if (state.status === 'loading') return false;
      listeners.delete(settle);
      resolve(state.status === 'ready' ? state : null);
      return true;
    };
    if (!settle()) listeners.add(settle);
  });
}

/**
 * After every change made here: a list answer that was asked before the change is dropped (it would bring the
 * old row back), and the list is read once more, behind what is shown, for the counts beside the row. When the
 * list was not read yet, the change has no row to show, and the fresh read brings it.
 */
function changedHere(change: (now: SocialAccountsState) => SocialAccountsState): void {
  asked += 1;
  if (state.owner !== currentAccount()) return;
  if (state.status === 'ready') set(change(state));
  loadSocialAccounts(state.status === 'ready');
}

/** A connect or a reconnect worked: the one row appears or changes in place. */
export function socialAccountConnected(account: SocialAccount): void {
  changedHere((now) => ({ ...now, accounts: withAccount(now.accounts, account) }));
}

/** A name the person gave (a Discord channel) was saved: the row shows it at once. */
export function socialAccountNamed(id: string, name: string): void {
  changedHere((now) => ({ ...now, accounts: now.accounts.map((account) => (account.id === id ? { ...account, name } : account)) }));
}

/** A disconnect worked: the row goes, or stays as disconnected while it has posts on hold. */
export function socialAccountDisconnected(id: string, onHold: number): void {
  changedHere((now) => ({ ...now, accounts: afterDisconnect(now.accounts, id, onHold) }));
}

/** The scheduled posts on the test network were set to post on a social account: none are left there. */
export function testNetworkPostsMoved(): void {
  changedHere((now) => ({ ...now, onTestNetwork: 0 }));
}

/** For a sign-out and tests: start again from nothing. */
export function resetSocialAccountsStore(): void {
  asked += 1;
  askedAbout.clear();
  picturesWaiting.clear();
  state = start();
  for (const listener of listeners) listener();
}

// A list of posts or the Calendar read posts: one on hold for a reason this list does not know reads it again.
whenPostsSeen((posts) => {
  if (state.status !== 'ready' || state.owner !== currentAccount()) return;
  if (needsReading(state.accounts, posts, askedAbout)) loadSocialAccounts(true);
});

/**
 * Pictures that did not load here, as shown (`usablePicture`), not yet matched to an account of this list: one that
 * failed before the list was read is asked about once it is.
 */
const picturesWaiting = new Set<string>();

/**
 * A social account's picture did not load here: its network is asked for the one it shows now, and the row shows that
 * at once. Only an address one of this list's accounts has is asked about (never a page's sample picture), and it is
 * sent as saved, since the picture shown is that address read as a URL.
 */
function askAboutPictures(): void {
  if (state.status !== 'ready' || state.owner !== currentAccount()) return;
  for (const address of picturesWaiting) {
    const account = state.accounts.find((one) => one.avatarUrl !== null && usablePicture(one.avatarUrl) === address);
    if (!account?.avatarUrl) continue;
    picturesWaiting.delete(address);
    const saved = account.avatarUrl;
    readPictureAgain(saved).then(
      ({ socialAccount: read }) => {
        if (read && read.avatarUrl !== saved) changedHere((now) => ({ ...now, accounts: now.accounts.map((one) => (one.id === read.id ? { ...one, avatarUrl: read.avatarUrl } : one)) }));
      },
      // Nothing to tell: the network's mark stays, as it was.
      () => undefined,
    );
  }
}
whenPictureFails((address) => {
  picturesWaiting.add(address);
  askAboutPictures();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Read once, when a screen first shows it, and again when another account is signed in here.
  if (state.status === 'idle' || state.owner !== currentAccount()) loadSocialAccounts();
  return () => listeners.delete(listener);
}

export const subscribeForTest = subscribe;
export const readForTest = (): SocialAccountsState => state;
/** The list as it is now, outside a screen (a press that must know an account's network). */
export const socialAccountsNow = (): SocialAccountsState => state;

export function useSocialAccounts(): SocialAccountsState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
}
