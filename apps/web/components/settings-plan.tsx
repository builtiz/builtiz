'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PLAN_PRICES_USD, PLANS, type CheckoutPlanStatus, type PlanName, type StartCheckoutRequest } from '@builtiz/contracts';
import { Notice } from '@/components/notice';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { Button } from '@/components/ui/button';
import { currentAccount } from '@/lib/current-account';
import { listenToPaddleCheckout, loadSandboxPaddle } from '@/lib/paddle-checkout';
import { fetchCheckoutPlan, startSandboxCheckout } from '@/lib/plan-checkout';
import { sentenceOf } from '@/lib/posts-api';

const PLAN_LABELS: Record<PlanName, string> = { free: 'Free', builder: 'Builder', pro: 'Pro' };
const CYCLES = [{ value: 'month', label: 'Monthly' }, { value: 'year', label: 'Yearly' }] as const;
type CheckoutState = 'idle' | 'opening' | 'open' | 'closed' | 'pending' | 'confirmed';

export function SettingsPlan({ initialChoice, token }: { initialChoice: StartCheckoutRequest; token: string | null }) {
  const [choice, setChoice] = useState(initialChoice);
  const [status, setStatus] = useState<CheckoutPlanStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkout, setCheckout] = useState<CheckoutState>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const [account] = useState(currentAccount);
  const active = useRef(false);
  const stopCheckout = useRef<(() => void) | null>(null);
  const opening = useRef(false);

  const readPlan = useCallback(async (expected?: StartCheckoutRequest) => {
    if (!account || !token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setProblem(null);
    try {
      const latest = await fetchCheckoutPlan(account);
      if (!active.current) return;
      setStatus(latest);
      if (expected && latest.plan === expected.plan && latest.activeInterval === expected.billingInterval) setCheckout('confirmed');
    } catch (failure) {
      if (active.current) {
        setStatus(null);
        setProblem(sentenceOf(failure, 'Builtiz could not load your plan. Try again.'));
      }
    } finally {
      if (active.current) setLoading(false);
    }
  }, [account, token]);

  useEffect(() => {
    active.current = true;
    void readPlan();
    return () => {
      active.current = false;
      stopCheckout.current?.();
    };
  }, [readPlan]);

  const begin = async () => {
    if (!token || !account || !status?.checkoutAvailable || opening.current) return;
    opening.current = true;
    setCheckout('opening');
    setProblem(null);
    try {
      const { transactionId } = await startSandboxCheckout(account, choice);
      if (!active.current || currentAccount() !== account) return;
      const paddle = await loadSandboxPaddle(token);
      if (!active.current || currentAccount() !== account) return;
      const stopListening = listenToPaddleCheckout((event) => {
        if (!active.current || currentAccount() !== account) return;
        if (event.data?.transaction_id && event.data.transaction_id !== transactionId) return;
        if (event.name === 'checkout.completed') {
          stopListening();
          setCheckout('pending');
          void readPlan(choice);
        } else if (event.name === 'checkout.closed' || event.name === 'checkout.error') {
          stopListening();
          stopCheckout.current = null;
          opening.current = false;
          if (event.name === 'checkout.closed') {
            setCheckout('closed');
          } else {
            setCheckout('idle');
            setProblem('The sandbox payment form could not open. Try again.');
          }
        }
      });
      stopCheckout.current = () => {
        stopListening();
        paddle.Checkout.close?.();
      };
      setCheckout('open');
      paddle.Checkout.open({ transactionId });
    } catch (failure) {
      if (active.current) {
        stopCheckout.current?.();
        stopCheckout.current = null;
        opening.current = false;
        setCheckout('idle');
        setProblem(sentenceOf(failure, 'Builtiz could not open sandbox checkout. Try again.'));
      }
    }
  };

  const choosing = checkout === 'idle' || checkout === 'closed';
  const canChoose = token && status?.checkoutAvailable && checkout !== 'pending' && checkout !== 'confirmed';
  const prices = PLAN_PRICES_USD[choice.plan];
  const price = prices[choice.billingInterval];

  return (
    <Section className="w-full max-w-column" aria-labelledby="plan-details">
      <SectionHeader title={canChoose ? 'Choose a plan' : 'Your plan'} titleId="plan-details">
        {status?.plan ? <span className="text-ink-secondary">Current plan · {PLAN_LABELS[status.plan]}</span> : null}
      </SectionHeader>
      <SectionBody>
        {checkout === 'closed' ? <Notice tone="note" role="status">Checkout closed.</Notice> : null}
        {checkout === 'confirmed' ? (
          <Notice tone="posted" role="status">Your sandbox plan is active.</Notice>
        ) : null}
        {checkout === 'pending' ? (
          <Notice tone="note" role="status" actions={
            <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void readPlan(choice)}>
              Check plan status
            </Button>
          }>Waiting for payment confirmation.</Notice>
        ) : null}
        {loading ? <p className="text-ink-secondary" role="status">Checking your plan…</p> : null}
        {problem ? (
          <Notice tone="not-posted" actions={!status && checkout !== 'pending' ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void readPlan()}>Try again</Button>
          ) : null}>{problem}</Notice>
        ) : null}
        {!loading && !problem && !canChoose && checkout === 'idle' ? (
          <p className="text-ink-secondary">Sandbox checkout is unavailable for this account.</p>
        ) : null}
        {canChoose ? (
          <>
            <fieldset disabled={!choosing}>
              <legend className="mb-2 font-semibold">Billing period</legend>
              <div className="flex flex-wrap items-center gap-x-6">
                {CYCLES.map(({ value, label }) => (
                  <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input type="radio" name="billing-interval" value={value} className="size-4 accent-foreground" checked={choice.billingInterval === value} onChange={() => setChoice({ ...choice, billingInterval: value })} />
                    {label}
                  </label>
                ))}
                <span className="text-ink-secondary">Save ${prices.month * 12 - prices.year} a year on {PLAN_LABELS[choice.plan]}</span>
              </div>
            </fieldset>
            <fieldset disabled={!choosing}>
              <legend className="sr-only">Plan</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['builder', 'pro'] as const).map((plan) => (
                  <label key={plan} className="flex cursor-pointer flex-col gap-2 rounded-xl border p-4 has-checked:border-foreground has-checked:bg-secondary">
                    <span className="flex items-center gap-2 text-lead font-semibold">
                      <input type="radio" name="plan" value={plan} className="size-4 accent-foreground" checked={choice.plan === plan} onChange={() => setChoice({ ...choice, plan })} />
                      {PLAN_LABELS[plan]}
                      <span className="ml-auto tabular-nums">${PLAN_PRICES_USD[plan][choice.billingInterval]} / {choice.billingInterval}</span>
                    </span>
                    <span>{PLANS[plan].socialAccountsPerNetwork} accounts per network</span>
                    <span>{PLANS[plan].xPostsPerMonth} X posts per month, including up to {PLANS[plan].xLinkPostsPerMonth} with links or images</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p>Both plans include unlimited posts outside X.</p>
            <div className="border-t pt-4">
              <p className="text-lead font-bold" aria-live="polite">{PLAN_LABELS[choice.plan]} · ${price} USD per {choice.billingInterval}</p>
              <p className="mt-1 text-ink-secondary">Paddle shows the total with tax before you confirm. Use test payment details only.</p>
            </div>
            <div>
              <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!choosing} onClick={() => void begin()}>
                {checkout === 'opening' ? 'Opening checkout…' : 'Continue to sandbox checkout'}
              </Button>
            </div>
          </>
        ) : null}
      </SectionBody>
    </Section>
  );
}
