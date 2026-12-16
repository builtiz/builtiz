'use client';

import type { SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { comeBackPlace } from './network-sign-in';
import { startNetworkSignIn, SocialAccountsProblem } from './social-accounts-api';
import { failureToast } from './toasts';
import { useSyncExternalStore } from 'react';

/** True while the browser is on its way to a network's page: a second press does nothing. */
let leaving = false;
/** The network the browser is on its way to, while it is. */
let leavingTo: SocialNetwork | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export const isLeaving = (): boolean => leaving;
const networkLeftFor = (): SocialNetwork | null => (leaving ? leavingTo : null);

/** The network the browser is on its way to, or null: what the screen reader is told ("Opening LinkedIn…"). */
export function useLeavingTo(): SocialNetwork | null {
  return useSyncExternalStore(onLeavingChange, networkLeftFor, () => null);
}

/** True while the browser is on its way to a network's sign-in page: every button that started it says so. */
export function useLeaving(): boolean {
  return useSyncExternalStore(onLeavingChange, isLeaving, () => false);
}

// Back from the network's page, a browser may show this page from its memory, as it was: the press is over.
if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || !leaving) return;
    leaving = false;
    tell();
  });
}
export function onLeavingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Where the network sends the person back: this page, once the post open on it is saved. The saver's code is already
 * on the page when a post is open, so the frame of every screen does not carry it.
 */
export function placeToComeBackTo(): Promise<string> {
  let openId: () => string | null = () => null;
  // A save that hangs does not keep the person here: after 5 seconds they go, as at sign-out, and the words stay kept.
  const flush = () =>
    Promise.race([
      import('./use-draft-saver').then((saver) => {
        openId = saver.savedOpenDraftId;
        return saver.flushOnScreenDraft();
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
    ]);
  return comeBackPlace(flush, () => window.location, () => openId());
}

/**
 * Sends the person to the network's own sign-in page, to connect a new account or reconnect `accountId`. They
 * come back to the page they are on now. A press that could not start says so, and nothing changes.
 */
export async function goToNetworkSignIn(network: SocialNetwork, accountId: string | null): Promise<void> {
  if (leaving) return;
  leaving = true;
  leavingTo = network;
  tell();
  try {
    const { address } = await startNetworkSignIn(network, accountId, await placeToComeBackTo());
    window.location.assign(address);
    // The page is leaving: the button keeps saying so. Back from the network, the page is new, or shown from the
    // browser's memory (`pageshow` above puts the button back).
    setTimeout(() => {
      leaving = false;
      tell();
    }, 10_000);
  } catch (problem) {
    leaving = false;
    tell();
    const name = RULES[network].name;
    failureToast(problem instanceof SocialAccountsProblem && problem.sentence ? problem.sentence : `Builtiz couldn't open ${name}. Nothing changed. Try again in 1 minute.`);
  }
}
