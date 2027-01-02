'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { useLayoutEffect, useRef, useState } from 'react';
import { theSession } from '../lib/session-store';
import { openCheckedProfile } from '../lib/social-accounts-store';
import { failureToast } from '../lib/toasts';
import { shownName } from '../lib/shown-name';

/** Keep the draft and its unsaved changes open while the person checks the other site. */
export function DeliveryProfile({ account, owner }: { account: SocialAccount; owner: string }) {
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const stop = () => pending.current?.abort();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, []);
  const network = RULES[account.network].name;
  const label = account.network === 'telegram' ? 'Open Telegram chat' : `Open ${network} profile`;

  async function check() {
    if (pending.current || !theSession().stillSignedInAs(owner)) return;
    // Reserve a tab on the actual click. An asynchronous window.open is often blocked.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      failureToast(`Your browser blocked the new tab. Check this account in ${network}.`);
      return;
    }
    tab.opener = null;
    const waiting = tab.document;
    waiting.title = `Checking ${network}…`;
    waiting.body.textContent = `Checking your ${network} account…`;
    const untouched = () => {
      // The person may have closed the tab or navigated elsewhere before the reply.
      try { return !tab.closed && tab.document === waiting && tab.location.href === 'about:blank'; }
      catch { return false; }
    };
    const close = () => { if (untouched()) tab.close(); };
    const attempt = new AbortController();
    attempt.signal.addEventListener('abort', close, { once: true });
    const timeout = window.setTimeout(() => {
      if (!attempt.signal.aborted && untouched() && theSession().stillSignedInAs(owner)) {
        failureToast(`The profile check timed out. Check this account in ${network}.`);
      }
      attempt.abort();
    }, 15_000);
    pending.current = attempt;
    setChecking(true);
    let opened = false;
    try {
      const result = await openCheckedProfile(account, owner, attempt.signal, (address) => {
        if (!untouched() || !theSession().stillSignedInAs(owner)) return;
        const link = waiting.createElement('a');
        link.href = address;
        link.rel = 'noreferrer noopener';
        link.referrerPolicy = 'no-referrer';
        link.click();
        opened = true;
      });
      if (attempt.signal.aborted || !theSession().stillSignedInAs(owner)) return;
      if (result === 'reconnect') failureToast('Reconnect this account to confirm its profile.');
      if (result === 'failed') failureToast('Builtiz could not confirm this profile. Try again later, or reconnect if your username changed.');
    } finally {
      window.clearTimeout(timeout);
      if (!opened) close();
      pending.current = null;
      setChecking(false);
    }
  }

  return (
    <button type="button" onClick={() => void check()} aria-disabled={checking} data-slot="quiet-link"
      className="rounded-sm text-link underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
      {checking ? `Checking ${network}…` : label}
      <span className="sr-only">{`, ${shownName(account)} (opens in a new tab)`}</span>
    </button>
  );
}
