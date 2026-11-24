'use client';

import type { SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { returnPathOf } from './network-sign-in';
import { startNetworkSignIn, SocialAccountsProblem } from './social-accounts-api';
import { failureToast } from './toasts';

/** True while the browser is on its way to a network's page: a second press does nothing. */
let leaving = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export const isLeaving = (): boolean => leaving;
export function onLeavingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Sends the person to the network's own sign-in page, to connect a new account or reconnect `accountId`. They
 * come back to the page they are on now. A press that could not start says so, and nothing changes.
 */
export async function goToNetworkSignIn(network: SocialNetwork, accountId: string | null): Promise<void> {
  if (leaving) return;
  leaving = true;
  tell();
  try {
    const { address } = await startNetworkSignIn(network, accountId, returnPathOf(window.location));
    window.location.assign(address);
    // The page is leaving: the button keeps saying so. If the person comes back with Back, the page is new.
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
