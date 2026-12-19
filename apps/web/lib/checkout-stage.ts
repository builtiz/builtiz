import type { PaddleMode } from './billing-config';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

export type CheckoutStage = 'attempted' | 'opened' | 'closed' | 'failed' | 'awaiting_confirmation';

export function stageForPaddleEvent(name: string | undefined): CheckoutStage | null {
  switch (name) {
    case 'checkout.loaded': return 'opened';
    case 'checkout.closed': return 'closed';
    case 'checkout.error':
    case 'checkout.payment.failed':
    case 'checkout.payment.error': return 'failed';
    case 'checkout.completed': return 'awaiting_confirmation';
    default: return null;
  }
}

/** Builtiz's API applies the current account's sharing choice. Each launch can report a stage once. */
export function recordCheckoutStage(mode: PaddleMode, account: string): (stage: CheckoutStage) => void {
  const reported = new Set<CheckoutStage>();
  return (stage) => {
    if (mode !== 'live' || currentAccount() !== account || reported.has(stage)) return;
    reported.add(stage);
    try {
      void fetch('/api/analytics/checkout', {
        method: 'POST',
        mode: 'same-origin',
        credentials: 'same-origin',
        cache: 'no-store',
        keepalive: true,
        headers: {
          'content-type': 'application/json',
          [CLIENT_HEADER]: CLIENT_HEADER_VALUE,
          [ACCOUNT_HEADER]: account,
        },
        body: JSON.stringify({ stage }),
      }).catch(() => undefined);
    } catch {
      // Checkout continues if the browser cannot send a stage notice.
    }
  };
}
