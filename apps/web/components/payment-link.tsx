'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import type { PaddleCheckoutConfig } from '@/lib/billing-config';
import { rememberCompletion } from '@/lib/checkout-completion';
import { listenToPaddleCheckout, loadPaddleCheckout } from '@/lib/paddle-checkout';

type PaymentLinkState = 'ready' | 'opening' | 'open' | 'delayed' | 'closed' | 'error' | 'returned';

export function PaymentLink({ checkout, transactionId }: { checkout: PaddleCheckoutConfig; transactionId: string }) {
  const sandbox = checkout.mode === 'sandbox';
  const [state, setState] = useState<PaymentLinkState>('ready');
  const opening = useRef(false);
  const active = useRef(false);
  const completed = useRef(false);
  const stopCheckout = useRef<(() => void) | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stopCheckout.current?.();
    };
  }, []);

  const open = async () => {
    if (opening.current || completed.current) return;
    opening.current = true;
    setState('opening');
    try {
      // Paddle.js automatically opens the _ptxn in the address. Consume the query before loading it so one press opens
      // only the validated transaction, once. Keep the ID in page memory for a retry if the provider cannot open.
      window.history.replaceState(null, '', window.location.pathname);
      const paddle = await loadPaddleCheckout(checkout);
      if (!active.current || completed.current) return;
      stopCheckout.current?.();
      stopCheckout.current = listenToPaddleCheckout(paddle, transactionId, ({ name }) => {
        if (!active.current) return;
        if (name === 'checkout.completed') {
          completed.current = true;
          rememberCompletion(checkout.mode, null, transactionId);
          setState('returned');
        } else if (name === 'checkout.loaded') {
          setState('open');
        } else if (name === 'checkout.closed' || name === 'checkout.error') {
          opening.current = false;
          setState(name === 'checkout.closed' ? 'closed' : 'error');
        }
      }, () => {
        if (active.current) setState('delayed');
      });
      setState('open');
      paddle.Checkout.open({ transactionId });
    } catch {
      if (!active.current || completed.current) return;
      stopCheckout.current?.();
      stopCheckout.current = null;
      opening.current = false;
      setState('error');
    }
  };

  return (
    <>
      <p className="text-ink-secondary">{sandbox ? 'Paddle opens the test payment form for this link.' : 'Continue to review and pay with Paddle.'}</p>
      {state === 'closed' ? <Notice tone="note" role="status">Checkout closed.</Notice> : null}
      {state === 'error' ? <Notice tone="not-posted" role="alert">The payment form reported a problem. If you already paid, check your plan before trying again.</Notice> : null}
      {state === 'returned' || state === 'delayed' ? (
        <>
          <Notice tone="note" role="status">
            {state === 'delayed' ? (
              <>
                <span className="block font-semibold">The payment form is taking longer than expected.</span>
                Check your plan before trying to pay again.
              </>
            ) : 'Check your plan in Builtiz for the payment status.'}
          </Notice>
          <div><Button asChild className="min-h-11"><Link href="/settings/plan">View plan in Builtiz</Link></Button></div>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <Button type="button" disabled={state === 'opening' || state === 'open'} onClick={() => void open()}>
            {state === 'opening' ? 'Opening checkout…' : sandbox ? 'Continue to sandbox checkout' : 'Continue to checkout'}
          </Button>
          <Link className="text-center text-body text-link underline underline-offset-2" href="/settings/plan">View plan in Builtiz</Link>
        </div>
      )}
    </>
  );
}
