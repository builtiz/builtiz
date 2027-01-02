'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PLAN_PRICES_USD, PLANS, type CheckoutPlanStatus, type CheckoutSelection, type PlanName, type StartCheckoutRequest } from '@builtiz/contracts';
import { Notice } from '@/components/notice';
import { PlanUsagePanel } from '@/components/plan-usage';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { currentAccount } from '@/lib/current-account';
import { recordCheckoutStage, stageForPaddleEvent } from '@/lib/checkout-stage';
import { clearCompletion, completedInTab, rememberCompletion } from '@/lib/checkout-completion';
import { watchCheckoutStatus, watchPlanDeadline } from '@/lib/checkout-status-watch';
import { allowsPaddleCheckout, type PaddleCheckoutConfig, type PaddleMode } from '@/lib/billing-config';
import { listenToPaddleCheckout, loadPaddleCheckout } from '@/lib/paddle-checkout';
import { CheckoutUnconfirmed, fetchCheckoutPlan, startPlanCheckout } from '@/lib/plan-checkout';
import { sentenceOf } from '@/lib/posts-api';
import { billingTimeWords } from '@/lib/plan-usage';
import { useSession } from '@/lib/session-store';
import { useTimeZone } from '@/lib/time-zone';

const PLAN_LABELS: Record<PlanName, string> = { free: 'Free', builder: 'Builder', pro: 'Pro' };
const CYCLES = [{ value: 'month', label: 'Monthly' }, { value: 'year', label: 'Yearly' }] as const;
type CheckoutState = 'idle' | 'opening' | 'open' | 'delayed' | 'closed';

function selectionLabel(selection: CheckoutSelection) {
  return `${PLAN_LABELS[selection.plan]} ${selection.billingInterval === 'month' ? 'monthly' : 'yearly'}`;
}

function sameSelection(left: CheckoutSelection, right: CheckoutSelection) {
  return left.plan === right.plan && left.billingInterval === right.billingInterval;
}

export function SettingsPlan({ initialChoice, mode, checkoutConfig, refundHref, portalHref }: {
  initialChoice: CheckoutSelection;
  mode: PaddleMode | null;
  checkoutConfig: PaddleCheckoutConfig | null;
  refundHref: string | null;
  portalHref: string | null;
}) {
  const sandbox = mode === 'sandbox';
  const [choice, setChoice] = useState(initialChoice);
  // The server also supplies defaults on a bare Settings visit. Only a complete, unambiguous
  // pricing link should take precedence over the customer's open checkout.
  const query = useSearchParams();
  const fromPricing = query.getAll('plan').length === 1 && query.get('plan') === initialChoice.plan &&
    query.getAll('interval').length === 1 && query.get('interval') === initialChoice.billingInterval;
  const [status, setStatus] = useState<CheckoutPlanStatus | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkout, setCheckout] = useState<CheckoutState>('idle');
  const [completedTransaction, setCompletedTransaction] = useState<string | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [checkoutErrorReference, setCheckoutErrorReference] = useState<string | null>(null);
  const [checksFinished, setChecksFinished] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState<string | null>(null);
  const [account] = useState(currentAccount);
  const { me } = useSession();
  const { shown: zone } = useTimeZone();
  const active = useRef(false);
  const firstRead = useRef(true);
  const reading = useRef(false);
  const refreshQueued = useRef(false);
  const stopCheckout = useRef<(() => void) | null>(null);
  const opening = useRef(false);
  const checkoutCompletions = useRef(0);
  const checkoutButton = useRef<HTMLButtonElement>(null);

  const readPlan = useCallback(async function read({ quiet = false, clearProblem = true, refresh = false } = {}): Promise<void | 'busy'> {
    // An existing payer can still get invoices when new checkouts are disabled.
    if (!account) {
      setLoading(false);
      return;
    }
    if (reading.current) {
      // A click or completion needs a snapshot taken after it, even during the last poll.
      // Coalesce these requests. Automatic polls keep their own bounded retry budget.
      if (refresh) {
        refreshQueued.current = true;
        setLoading(true);
      }
      return 'busy';
    }
    reading.current = true;
    const completionsAtRead = checkoutCompletions.current;
    if (!quiet) setLoading(true);
    if (clearProblem) setProblem(null);
    try {
      const latest = await fetchCheckoutPlan(account);
      if (!active.current || currentAccount() !== account) return;
      // An older status check must not clear a completion that arrived while it was in flight.
      if (refreshQueued.current || completionsAtRead !== checkoutCompletions.current) return;
      setStatus(latest);
      setCheckedAt(new Date().toISOString());
      // After a successful read, use only the reference supplied for the current checkout.
      setCheckoutErrorReference(null);
      // A change to processing or a temporary loss of billing access is not a resolution.
      if (latest.subscription || latest.checkoutAvailable) setUnconfirmed(false);
      setNeedsCheck(false);
      if (firstRead.current && latest.checkout && !fromPricing) {
        const { plan, billingInterval } = latest.checkout;
        setChoice({ plan, billingInterval });
      }
      firstRead.current = false;
      // Only a verified resolution or a different open transaction releases a completion in this tab.
      // A provider lagging behind the callback can still report that same transaction as open.
      if (mode && (latest.subscription || (latest.checkoutAvailable && !latest.checkout))) {
        clearCompletion(mode, account);
        setCompletedTransaction(null);
      } else if (mode && (latest.checkout?.state === 'open' || latest.checkout?.state === 'restart')) {
        const openId = latest.checkout.transactionId;
        const completed = completedInTab(mode, account, openId);
        setCompletedTransaction((seen) => seen === openId || completed ? openId : null);
      }
    } catch (failure) {
      if (active.current && !refreshQueued.current && completionsAtRead === checkoutCompletions.current) {
        setNeedsCheck(true);
        setProblem(sentenceOf(failure, 'Builtiz could not load your plan. Try again.'));
      }
    } finally {
      reading.current = false;
      const again = refreshQueued.current;
      refreshQueued.current = false;
      if (again && active.current && currentAccount() === account) await read();
      else if (active.current) setLoading(false);
    }
  }, [account, mode, fromPricing]);

  useEffect(() => {
    active.current = true;
    void readPlan();
    return () => {
      active.current = false;
      stopCheckout.current?.();
    };
  }, [readPlan]);

  const reservation = status?.checkout;
  const subscription = status?.subscription;
  const uncertain = reservation?.state === 'uncertain' || (unconfirmed && reservation?.state !== 'processing');
  const statusReference = reservation?.state === 'processing' || reservation?.state === 'uncertain'
    ? reservation.reference : undefined;
  const reference = statusReference ?? checkoutErrorReference;
  const supportHref = reference ? `/settings/support?ref=${encodeURIComponent(reference)}` : '/settings/support?topic=billing';
  const pending = !subscription && !uncertain && (completedTransaction !== null || reservation?.state === 'processing');

  // A checkout can alternate between processing and unknown. Share one retry budget.
  const waiting = pending || uncertain;
  useEffect(() => {
    if (!waiting) return;
    return watchCheckoutStatus(() => readPlan({ quiet: true }), () => setChecksFinished(true));
  }, [waiting, readPlan]);

  const pastDue = subscription?.status === 'past_due';
  const xGrace = subscription?.xGrace;
  const cancelAt = subscription?.cancelAt ?? null;
  const cutoff = xGrace && !xGrace.expired && (!cancelAt || xGrace.endsAt < cancelAt) ? xGrace.endsAt : null;
  const choosing = checkout === 'idle' || checkout === 'closed';
  const returningBuyer = mode !== null && status?.plan === 'free' && choosing;
  // Paddle may open in another tab or the browser may restore this page from its back cache.
  // Recheck on return and at the earlier of the plan end or the X payment deadline.
  // Only the server decides when the plan changes and whether X can post.
  useEffect(() => {
    if (waiting || (!subscription && !returningBuyer)) return;
    const refresh = () => {
      // A payment link in a different tab can settle an order while this page still offers Resume.
      if (!document.hidden && !opening.current && currentAccount() === account) {
        void readPlan({ quiet: !returningBuyer, refresh: true });
      }
    };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', onShow);
    const stopGrace = watchPlanDeadline(cutoff, refresh);
    const stopCancellation = watchPlanDeadline(cancelAt, refresh);
    return () => {
      stopGrace();
      stopCancellation();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', onShow);
    };
  }, [account, cancelAt, cutoff, returningBuyer, subscription, waiting, readPlan]);

  const restart = reservation?.state === 'restart' ? reservation : null;
  const replacement = reservation?.state === 'open' && !sameSelection(reservation, choice) ? reservation : null;
  const canChoose = Boolean(mode && checkoutConfig?.mode === mode && allowsPaddleCheckout(mode) && status?.checkoutAvailable && !subscription && !pending && !uncertain && !needsCheck && !loading);

  const unavailable = !loading && !problem && !canChoose && !pending && !uncertain && !subscription && checkout === 'idle';

  const begin = async (confirmedRestart?: string) => {
    if (!mode || !checkoutConfig || !account || !canChoose || !choosing || opening.current) return;
    if (confirmedRestart !== restart?.transactionId) return;
    opening.current = true;
    const completionsAtStart = checkoutCompletions.current;
    const canFinishOpening = () => active.current && currentAccount() === account &&
      checkoutCompletions.current === completionsAtStart;
    let cleanUpNewOverlay: (() => void) | undefined;
    const recordStage = recordCheckoutStage(mode, account);
    recordStage('attempted');
    setChecksFinished(false);
    setConfirmRestart(null);
    setCheckout('opening');
    setProblem(null);
    const request: StartCheckoutRequest = restart
      ? { ...choice, replaceTransactionId: restart.transactionId, restart: true }
      : replacement ? { ...choice, replaceTransactionId: replacement.transactionId } : choice;
    try {
      const { transactionId } = await startPlanCheckout(account, mode, request);
      if (!canFinishOpening()) return;
      setStatus((previous) => previous?.plan
        ? { ...previous, checkout: { ...choice, state: 'open', transactionId } }
        : previous);
      const paddle = await loadPaddleCheckout(checkoutConfig);
      if (!canFinishOpening()) return;
      stopCheckout.current?.();
      cleanUpNewOverlay = listenToPaddleCheckout(paddle, transactionId, (event) => {
        if (!active.current || currentAccount() !== account) return;
        const stage = stageForPaddleEvent(event.name);
        if (stage) recordStage(stage);
        if (event.name === 'checkout.completed') {
          checkoutCompletions.current += 1;
          rememberCompletion(mode, account, transactionId);
          setCompletedTransaction(transactionId);
          opening.current = false;
          setCheckout('idle');
          void readPlan({ refresh: true });
        } else if (event.name === 'checkout.loaded') {
          setCheckout('open');
        } else if (event.name === 'checkout.closed' || event.name === 'checkout.error') {
          opening.current = false;
          setCheckout(event.name === 'checkout.closed' ? 'closed' : 'idle');
          if (event.name === 'checkout.error') setProblem('The payment form could not open. Try again.');
        }
      }, () => {
        if (!canFinishOpening()) return;
        setCheckout('delayed');
        void readPlan();
      });
      stopCheckout.current = cleanUpNewOverlay;
      setCheckout('open');
      paddle.Checkout.open({ transactionId });
    } catch (failure) {
      if (canFinishOpening()) {
        if (cleanUpNewOverlay) {
          cleanUpNewOverlay();
          stopCheckout.current = null;
        }
        opening.current = false;
        setCheckout('idle');
        if (failure instanceof CheckoutUnconfirmed) {
          recordStage('awaiting_confirmation');
          setUnconfirmed(true);
          setCheckoutErrorReference(failure.reference);
          return;
        }
        setNeedsCheck(true);
        recordStage('failed');
        setProblem(sentenceOf(failure, 'Builtiz could not open checkout. Try again.'));
        void readPlan({ clearProblem: false });
      }
    }
  };

  const cutoffLabel = cutoff ? billingTimeWords(cutoff, zone) : null;
  const subscriptionDate = cancelAt ?? (subscription?.status === 'active' ? subscription.periodEndsAt : null);
  const subscriptionDateLabel = subscriptionDate ? billingTimeWords(subscriptionDate, zone) : null;
  const prices = PLAN_PRICES_USD[choice.plan];
  const price = prices[choice.billingInterval];
  // A missed renewal can change X limits without changing the plan name.
  const usage = status?.plan && account ? (
    <PlanUsagePanel key={`${account}:${status.plan}:${xGrace?.expired ? 'hold' : 'normal'}`} account={account} plan={status.plan} zone={zone} />
  ) : null;
  const showBillingFirst = Boolean(cancelAt || pastDue || subscription?.status === 'paused');

  if (!mode && unavailable && status?.plan === 'free' && !reservation && !needsCheck) {
    return (
      <Section className="w-full max-w-column" aria-labelledby="plan-details">
        <SectionHeader title="Your Free plan" titleId="plan-details" />
        <SectionBody>
          <p>Free includes {PLANS.free.postsPerMonth} posts a month and one account per supported network. One update to three accounts uses three posts.</p>
          {checkedAt ? <p className="text-sm text-ink-secondary">Plan status checked <time dateTime={checkedAt}>{billingTimeWords(checkedAt, zone)}</time>.</p> : null}
          {account ? <PlanUsagePanel key={`${account}:free`} account={account} plan="free" zone={zone} /> : null}
          <p className="text-ink-secondary">Posting on X requires a paid plan. Upgrades are currently closed.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild className="min-h-11"><a href="/">Back to Write</a></Button>
            <a className="text-link underline underline-offset-4" href={supportHref}>Get help with your plan</a>
          </div>
        </SectionBody>
      </Section>
    );
  }

  return (
    <Section className="w-full max-w-column" aria-labelledby="plan-details">
      <SectionHeader title={canChoose ? 'Choose a plan' : 'Your plan'} titleId="plan-details">
        {status?.plan ? <span className="text-ink-secondary">Current plan · {PLAN_LABELS[status.plan]}</span> : null}
      </SectionHeader>
      <SectionBody>
        {checkedAt ? (
          <p className="text-sm text-ink-secondary">
            Plan status checked <time dateTime={checkedAt}>{billingTimeWords(checkedAt, zone)}</time>.
            {needsCheck ? ' The latest check did not complete.' : null}
          </p>
        ) : null}
        {status?.plan && me?.accountId === account ? (
          <p className="text-ink-secondary">Billing account · <span className="break-all">{me.user.email}</span></p>
        ) : null}
        {!showBillingFirst ? usage : null}
        {checkout === 'closed' && !reservation && !pending && !subscription ? <Notice tone="note" role="status">Checkout closed.</Notice> : null}
        {subscription ? (
          <>
            {subscription.status === 'active' && !cancelAt ? <Notice tone="posted" role="status">{sandbox ? 'Your sandbox plan is active.' : 'Your plan is active.'}</Notice> : null}
            {pastDue ? (
              <Notice>
                <span className="block font-semibold">Payment is past due. Update your payment method in Paddle.</span>
                {xGrace?.expired
                  ? 'Posting on X is on hold.'
                  : cutoff
                    ? <>Posting on X will pause on <time dateTime={cutoff}>{cutoffLabel}</time> unless payment goes through.</>
                    : xGrace ? null : 'Posting on X pauses after 7 days without payment.'}
                {' '}Your limits on other networks stay the same while payment is past due.
                {(!cancelAt || xGrace?.expired || cutoff) ? (
                  <span className="mt-2 block">Once payment is confirmed, only eligible X posts scheduled for later resume automatically. Reschedule any missed posts.</span>
                ) : null}
              </Notice>
            ) : null}
            {subscription.status === 'paused' ? <Notice>{sandbox ? 'Your sandbox plan is paused.' : 'Your plan is paused.'} Contact support below to check how to resume it.</Notice> : null}
            {cancelAt ? (
              <Notice tone="note" role="status">
                <span className="block font-semibold">Renewal is canceled.</span>
                {subscription.status === 'paused'
                  ? 'Your plan is already on Free.'
                  : 'When your subscription ends, your account switches to Free.'}
                {' '}X posts and posts beyond the monthly limit of {PLANS.free.postsPerMonth} on other networks go on hold. Nothing is deleted.
                <Link href="/?view=scheduled" className="mt-1 flex min-h-11 w-fit items-center font-semibold text-link underline underline-offset-4">Review scheduled posts</Link>
              </Notice>
            ) : null}
            <dl className="space-y-2">
              <div><dt className="font-semibold">Billing period</dt><dd>{subscription.billingInterval === 'month' ? 'Monthly' : 'Yearly'}</dd></div>
              {subscriptionDate && subscriptionDateLabel ? (
                <div><dt className="font-semibold">{cancelAt ? 'Subscription ends' : 'Next renewal'}</dt><dd><time dateTime={subscriptionDate}>{subscriptionDateLabel}</time></dd></div>
              ) : null}
            </dl>
            {!portalHref ? <p className="text-ink-secondary">Use the link in your Paddle receipt to manage your subscription or download invoices.</p> : null}
            {!waiting ? (
              <Button type="button" variant="outline" className="min-h-11 aria-disabled:opacity-50" aria-disabled={loading}
                onClick={() => { if (!loading) void readPlan({ refresh: true }); }}>
                Check plan status
              </Button>
            ) : null}
          </>
        ) : null}
        {checkout === 'delayed' && !waiting && !subscription ? (
          <Notice tone="note" role="status">
            <span className="block font-semibold">The payment form is taking longer than expected.</span>
            If you already paid, don’t pay again. If the form never opened, reload this page to review your order.
            <span className="mt-2 block">
              <Button type="button" variant="outline" aria-disabled={loading} className="min-h-11 aria-disabled:opacity-50" onClick={() => { if (!loading) void readPlan({ refresh: true }); }}>
                Check plan status
              </Button>
            </span>
          </Notice>
        ) : null}
        {waiting ? (
          <Notice tone={checksFinished ? 'needs-you' : 'note'} role="status" actions={
            <>
              {/* Keep focus on the status check so Tab still leads to support after a refresh. */}
              <Button type="button" variant="outline" size="sm" aria-disabled={loading} className="aria-disabled:opacity-50" onClick={() => { if (!loading) void readPlan({ refresh: true }); }}>
                Check plan status
              </Button>
              <Button asChild variant="outline" size="sm"><a href={supportHref}>Contact Builtiz support</a></Button>
            </>
          }>
            <span className="block font-semibold">
              {checksFinished ? 'Confirmation is taking longer than usual.' : uncertain ? 'We’re checking your checkout status.' : 'Waiting for payment confirmation.'}
            </span>
            {reservation ? <span className="block">{PLAN_LABELS[reservation.plan]} · {reservation.billingInterval === 'year' ? 'Yearly' : 'Monthly'}</span> : null}
            {checksFinished
              ? 'Checkout is on hold to prevent a second payment. Return to Plan and billing later or contact support for help.'
              : 'This page updates automatically. You don’t need to pay again.'}
            {reference ? <span className="block break-all">Reference {reference}</span> : null}
          </Notice>
        ) : null}
        {loading ? <p className="text-ink-secondary" role="status">Checking your plan…</p> : null}
        {problem && !waiting ? (
          <Notice tone="not-posted" actions={needsCheck ? (
            <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void readPlan()}>Try again</Button>
          ) : null}>{problem}</Notice>
        ) : null}
        {unavailable ? (
          <>
            <Notice tone="note" role="status">
              <span className="block font-semibold">{sandbox ? 'Sandbox checkout is unavailable for this account.' : 'Checkout is unavailable for this account.'}</span>
              {reservation ? 'Contact support to check your existing order before trying again.'
                : status?.plan === 'free' ? `Free includes up to ${PLANS.free.postsPerMonth} posts a month outside X and one account per supported network. Posting on X requires a paid plan.`
                : 'You can keep writing drafts. Contact support if you expected access to checkout.'}
            </Notice>
            <div className="flex flex-wrap items-center gap-3">
              {!reservation ? <Button asChild className="min-h-11"><a href="/">Back to Write</a></Button> : null}
              <a className="text-link underline underline-offset-4" href={supportHref}>Get help with billing</a>
            </div>
          </>
        ) : null}
        {canChoose ? (
          <>
            {reservation?.state === 'open' && !replacement && checkout !== 'delayed' ? <Notice tone="note" role="status">{checkout === 'closed' ? 'Checkout closed.' : sandbox ? 'You have a sandbox checkout in progress.' : 'You have a checkout in progress.'}</Notice> : null}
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
              <p className="mt-1 text-ink-secondary">Renews each {choice.billingInterval} until canceled. Paddle shows the total with tax before you confirm. {sandbox ? 'Use test payment details only.' : null}</p>
            </div>
            {replacement && choosing ? (
              <Notice actions={
                <Button type="button" variant="outline" size="sm" onClick={() => setChoice({ plan: replacement.plan, billingInterval: replacement.billingInterval })}>
                  Keep {selectionLabel(replacement)}
                </Button>
              }>To continue with {selectionLabel(choice)}, replace your open {selectionLabel(replacement)} checkout.</Notice>
            ) : null}
            {restart && choosing ? <Notice>Start a new checkout after closing your unfinished {selectionLabel(restart)} checkout.</Notice> : null}
            <div>
              <Button ref={checkoutButton} type="button" className="min-h-11 w-full sm:w-auto" disabled={!choosing} onClick={() => restart ? setConfirmRestart(restart.transactionId) : void begin()}>
                {checkout === 'opening' ? 'Opening checkout…' : restart ? 'Review restart' : replacement ? (sandbox ? 'Replace sandbox checkout' : 'Replace checkout') : reservation?.state === 'open' ? (sandbox ? 'Resume sandbox checkout' : 'Resume checkout') : (sandbox ? 'Continue to sandbox checkout' : 'Continue to checkout')}
              </Button>
            </div>
          </>
        ) : null}
        {canChoose && restart ? (
          <AlertDialog open={confirmRestart === restart.transactionId} onOpenChange={(open) => { if (!open) setConfirmRestart(null); }}>
            <AlertDialogContent onCloseAutoFocus={(event) => {
              if (!checkoutButton.current || checkoutButton.current.disabled) return;
              event.preventDefault();
              checkoutButton.current.focus();
            }}>
              <AlertDialogHeader>
                <AlertDialogTitle>Restart checkout?</AlertDialogTitle>
                <AlertDialogDescription>
                  This closes your unfinished {selectionLabel(restart)} checkout and opens a new one for {selectionLabel(choice)}.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Go back</AlertDialogCancel>
                <AlertDialogAction onClick={() => void begin(restart.transactionId)}>Close and start new checkout</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
        {portalHref && status?.plan && !loading ? (
          <section aria-labelledby="billing-history" className="space-y-2 border-t pt-4">
            <h2 id="billing-history" className="font-semibold">Payments and invoices</h2>
            <p className="text-ink-secondary">
              {cancelAt
                ? 'See past payments, download invoices or update your payment method.'
                : subscription
                  ? 'See past payments, download invoices, update your payment method or cancel renewal.'
                  : 'If you paid for a plan before, you can still see past payments and download invoices.'}
            </p>
            <p className="text-ink-secondary">Sign in to Paddle with the email you used at checkout.</p>
            <Button asChild variant={subscription ? 'default' : 'outline'} className="h-auto min-h-11 w-full whitespace-normal py-2 text-center sm:w-auto">
              <a href={portalHref} referrerPolicy="no-referrer">{sandbox ? 'Manage sandbox billing in Paddle' : 'Manage billing in Paddle'}</a>
            </Button>
          </section>
        ) : null}
        {refundHref && (canChoose || subscription || pending || (portalHref && status?.plan)) ? (
          <a className="w-fit text-link underline underline-offset-4" href={refundHref}>Refund policy</a>
        ) : null}
        {!unavailable && !waiting ? <a className="w-fit text-link underline underline-offset-4" href={supportHref}>Get help with billing</a> : null}
        {showBillingFirst ? usage : null}
      </SectionBody>
    </Section>
  );
}
