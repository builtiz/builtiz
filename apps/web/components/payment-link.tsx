'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { listenToPaddleCheckout, loadSandboxPaddle } from '@/lib/paddle-checkout';

type PaymentLinkState = 'ready' | 'opening' | 'open' | 'closed' | 'error' | 'returned';

export function PaymentLink({ token, transactionId }: { token: string; transactionId: string }) {
  const [state, setState] = useState<PaymentLinkState>('ready');
  const opening = useRef(false);
  const active = useRef(false);
  const stopCheckout = useRef<(() => void) | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stopCheckout.current?.();
    };
  }, []);

  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setState('opening');
    try {
      // Paddle.js automatically opens the _ptxn in the address. Consume the query before loading it so one press opens
      // only the validated transaction, once. Keep the ID in page memory for a retry if the provider cannot open.
      window.history.replaceState(null, '', window.location.pathname);
      const paddle = await loadSandboxPaddle(token);
      if (!active.current) return;
      const stopListening = listenToPaddleCheckout(({ name, data }) => {
        if (data?.transaction_id && data.transaction_id !== transactionId) return;
        if (name === 'checkout.completed') {
          stopListening();
          setState('returned');
        } else if (name === 'checkout.closed' || name === 'checkout.error') {
          stopListening();
          stopCheckout.current = null;
          opening.current = false;
          setState(name === 'checkout.closed' ? 'closed' : 'error');
        }
      });
      stopCheckout.current = () => {
        stopListening();
        paddle.Checkout.close?.();
      };
      setState('open');
      paddle.Checkout.open({ transactionId });
    } catch {
      if (!active.current) return;
      stopCheckout.current?.();
      stopCheckout.current = null;
      opening.current = false;
      setState('error');
    }
  };

  return (
    <>
      <p className="text-ink-secondary">Paddle opens the test payment form for this link.</p>
      {state === 'closed' ? <Notice tone="note" role="status">Checkout closed.</Notice> : null}
      {state === 'error' ? <Notice tone="not-posted">The sandbox payment form could not open. Try again.</Notice> : null}
      {state === 'returned' ? (
        <>
          <Notice tone="note" role="status">Check your plan in Builtiz for the payment status.</Notice>
          <div><Button asChild><Link href="/settings/plan">View plan in Builtiz</Link></Button></div>
        </>
      ) : (
        <div>
          <Button type="button" disabled={state === 'opening' || state === 'open'} onClick={() => void open()}>
            {state === 'opening' ? 'Opening checkout…' : 'Continue to sandbox checkout'}
          </Button>
        </div>
      )}
    </>
  );
}
