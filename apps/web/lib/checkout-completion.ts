import type { PaddleMode } from './billing-config';

// A completion only suppresses a retry in this tab. It can never grant access to a plan.
const accountKey = (mode: PaddleMode, account: string) => `builtiz:${mode}-checkout-completed:${account}`;
const linkKey = (mode: PaddleMode, id: string) => `builtiz:${mode}-payment-link-completed:${id}`;

export function rememberCompletion(mode: PaddleMode, account: string | null, transactionId: string) {
  try {
    // A signed-out payment link has no account yet. Keep its marker separate until the
    // authenticated plan response identifies this exact order in the same environment.
    if (account) window.sessionStorage.setItem(accountKey(mode, account), transactionId);
    else window.sessionStorage.setItem(linkKey(mode, transactionId), '1');
  } catch {
    // Storage may be disabled. The open page still tracks its own completion.
  }
}

export function clearCompletion(mode: PaddleMode, account: string) {
  try {
    window.sessionStorage.removeItem(accountKey(mode, account));
  } catch {
    // The server's latest result still takes precedence.
  }
}

/** Call only with the open or restartable order returned by the signed-in plan endpoint. */
export function completedInTab(mode: PaddleMode, account: string, transactionId: string): boolean {
  try {
    const key = accountKey(mode, account);
    const linked = linkKey(mode, transactionId);
    const previous = window.sessionStorage.getItem(key);
    if (window.sessionStorage.getItem(linked) === '1') {
      rememberCompletion(mode, account, transactionId);
      if (window.sessionStorage.getItem(key) === transactionId) window.sessionStorage.removeItem(linked);
      return true;
    }
    if (previous && previous !== transactionId) clearCompletion(mode, account);
    return previous === transactionId;
  } catch {
    return false;
  }
}
