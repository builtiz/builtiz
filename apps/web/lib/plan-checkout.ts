import { PLAN_NAMES, type CheckoutPlanStatus, type StartCheckoutRequest, type StartCheckoutResponse } from '@builtiz/contracts';
import { allowsPaddleCheckout, type PaddleMode } from './billing-config';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { ApiRefusal } from './posts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';
import { supportReference } from './support-message';

export class CheckoutUnconfirmed extends ApiRefusal {
  constructor(readonly reference: string | null) {
    super(503, 'Checkout is on hold while we confirm its status. You don’t need to pay again.', 'checkout_unconfirmed');
  }
}

export function checkoutChoice(plan: unknown, interval: unknown): StartCheckoutRequest {
  return { plan: plan === 'pro' ? 'pro' : 'builder', billingInterval: interval === 'year' ? 'year' : 'month' };
}

async function planRequest(account: string, choice?: StartCheckoutRequest): Promise<unknown> {
  if (currentAccount() !== account) throw new ApiRefusal(401, null);
  const response = await fetch(choice ? '/api/plan/checkout' : '/api/plan', {
    headers: {
      [ACCOUNT_HEADER]: account,
      ...(choice ? { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}),
    },
    ...(choice ? { method: 'POST', body: JSON.stringify(choice) } : { signal: AbortSignal.timeout(15_000) }),
    cache: 'no-store',
  });
  if (currentAccount() !== account) throw new ApiRefusal(401, null);
  if (response.status === 401) refusedForNotSignedIn();
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const reference = supportReference(response.headers.get('x-builtiz-reference'));
    const suffix = reference ? ` Reference: ${reference}` : '';
    if (response.status === 503 && asRecord(value)?.code === 'checkout_unconfirmed') {
      throw new CheckoutUnconfirmed(reference);
    }
    if (choice && response.status === 503 && asRecord(value)?.code === 'checkout_not_opened') {
      throw new ApiRefusal(503, 'No checkout was opened. Try again later or contact support.' + suffix, 'checkout_not_opened');
    }
    const message = asRecord(value)?.message;
    throw new ApiRefusal(response.status, response.status < 500 && typeof message === 'string' ? message : suffix ? `Builtiz could not complete this request.${suffix}` : null);
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function billingDate(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new ApiRefusal(502, null);
  }
  return value;
}

function readSubscription(raw: unknown): NonNullable<CheckoutPlanStatus['subscription']> {
  const record = asRecord(raw);
  const status = record?.status;
  const billingInterval = record?.billingInterval;
  if (!record || (status !== 'active' && status !== 'past_due' && status !== 'paused') ||
      (billingInterval !== 'month' && billingInterval !== 'year')) throw new ApiRefusal(502, null);
  const subscription = { status, billingInterval, periodEndsAt: billingDate(record.periodEndsAt), cancelAt: billingDate(record.cancelAt) } as const;
  if (record.xGrace === undefined) return subscription;
  const grace = asRecord(record.xGrace);
  const endsAt = billingDate(grace?.endsAt);
  if (status !== 'past_due' || !endsAt || typeof grace?.expired !== 'boolean') throw new ApiRefusal(502, null);
  return { ...subscription, xGrace: { endsAt, expired: grace.expired } };
}

function readCheckout(raw: unknown): NonNullable<CheckoutPlanStatus['checkout']> {
  const record = asRecord(raw);
  const plan = record?.plan;
  const billingInterval = record?.billingInterval;
  if (!record || (plan !== 'builder' && plan !== 'pro') || (billingInterval !== 'month' && billingInterval !== 'year')) {
    throw new ApiRefusal(502, null);
  }
  const { state, transactionId } = record;
  if ((state === 'open' || state === 'restart') && typeof transactionId === 'string' && /^txn_[a-z0-9]{26}$/.test(transactionId)) {
    return { plan, billingInterval, state, transactionId };
  }
  if (state === 'processing' || state === 'uncertain') {
    const reference = supportReference(record.reference);
    return { plan, billingInterval, state, ...(reference ? { reference } : {}) };
  }
  throw new ApiRefusal(502, null);
}

export async function fetchCheckoutPlan(account: string): Promise<CheckoutPlanStatus> {
  const value = asRecord(await planRequest(account));
  if (value?.plan === null && value.checkoutAvailable === false) return { plan: null, checkoutAvailable: false };
  const plan = PLAN_NAMES.find((name) => name === value?.plan);
  if (!plan || typeof value?.checkoutAvailable !== 'boolean') throw new ApiRefusal(502, null);
  const interval = value.activeInterval;
  if (interval !== undefined && (plan === 'free' || value.checkoutAvailable || (interval !== 'month' && interval !== 'year'))) throw new ApiRefusal(502, null);
  const subscription = value.subscription === undefined ? undefined : readSubscription(value.subscription);
  const checkout = value.checkout === undefined ? undefined : readCheckout(value.checkout);
  if ((value.checkoutAvailable && (plan !== 'free' || subscription || (checkout && checkout.state !== 'open' && checkout.state !== 'restart'))) ||
      (checkout && (subscription || plan !== 'free')) ||
      (subscription && interval && (subscription.status !== 'active' || subscription.billingInterval !== interval))) {
    throw new ApiRefusal(502, null);
  }
  return {
    plan, checkoutAvailable: value.checkoutAvailable,
    ...(interval ? { activeInterval: interval } : {}),
    ...(subscription ? { subscription } : {}),
    ...(checkout ? { checkout } : {}),
  };
}

export async function startPlanCheckout(account: string, mode: PaddleMode, choice: StartCheckoutRequest): Promise<StartCheckoutResponse> {
  if (!allowsPaddleCheckout(mode)) throw new ApiRefusal(503, null);
  const value = asRecord(await planRequest(account, choice));
  const transactionId = value?.transactionId;
  if (typeof transactionId !== 'string' || !/^txn_[a-z0-9]{26}$/.test(transactionId)) throw new ApiRefusal(502, null);
  return { transactionId };
}
