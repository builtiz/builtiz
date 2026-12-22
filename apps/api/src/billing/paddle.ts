import { PAID_CHECKOUT_READY, PLAN_PRICES_USD } from '@builtiz/contracts';
import { onThisMachine } from '../networks/networks.js';
import type { AdjustmentFacts, BillingInterval, BillingProvider, CompletedCheckout, PaidPlan, ProviderAdjustment, ProviderEnv, ProviderEvent, ProviderSubscription, ProviderTransaction, ReadEnvelope, SandboxCheckoutProvider, SandboxCheckoutStatus, SubscriptionStatus } from './provider.js';
import { CheckoutPriceError, CheckoutTermsError, ProviderError } from './provider.js';

/**
 * Paddle Billing (`docs/research/2026-12-08-billing/study.md`, section 1; field names read from Paddle's API
 * reference on 8 Dec 2026). A few `fetch` calls, no SDK. Server-side only: the API key never reaches a browser.
 *
 * PADDLE_API_KEY: the API key. Sandbox keys start `pdl_sdbx_apikey_`, live keys `pdl_live_apikey_`: the API refuses to
 * start when the key's world is not the one BILLING names, so a sandbox key never runs live, nor the reverse.
 * PADDLE_WEBHOOK_SECRETS: the webhook destination's secret key, and the previous one during a rotation (comma-separated).
 * PADDLE_PRICE_BUILDER_MONTH, PADDLE_PRICE_BUILDER_YEAR, PADDLE_PRICE_PRO_MONTH, PADDLE_PRICE_PRO_YEAR: the four prices.
 * PADDLE_FOUNDING_DISCOUNT_MONTH, PADDLE_FOUNDING_DISCOUNT_YEAR: the two founding-member discounts (optional).
 * PADDLE_DEV_URL: tests and local demos only, a stand-in on this machine in place of Paddle's API. Refused in production.
 */
export interface PaddleConfig {
  env: ProviderEnv;
  apiKey: string;
  apiUrl: string;
  webhookSecrets: string[];
  prices: Record<string, { plan: PaidPlan; billingInterval: BillingInterval }>;
  foundingDiscounts: string[];
}

const PRICE = /^pri_[a-z0-9]{26}$/;
const DISCOUNT = /^dsc_[a-z0-9]{26}$/;
const KEY = /^pdl_(live|sdbx)_apikey_[A-Za-z0-9_]{20,120}$/;
/** Ids Builtiz puts in an address: checked by shape first, so a webhook can never steer a call elsewhere. */
export const SUBSCRIPTION_ID = /^sub_[a-z0-9]{26}$/;
export const TRANSACTION_ID = /^txn_[a-z0-9]{26}$/;

/** Reads Paddle's settings for BILLING's world. Throws a sentence naming the setting that is wrong; never prints a key. */
export function readPaddle(env: Record<string, string | undefined>, world: ProviderEnv): PaddleConfig {
  const value = (name: string) => env[name]?.trim() ?? '';
  const apiKey = value('PADDLE_API_KEY');
  if (!KEY.test(apiKey)) throw new Error('PADDLE_API_KEY is missing or is not a Paddle API key.');
  const keyWorld = apiKey.startsWith('pdl_sdbx_') ? 'sandbox' : 'live';
  if (keyWorld !== world) throw new Error(`PADDLE_API_KEY is a ${keyWorld} key, and BILLING is ${world}. Use a ${world} key.`);
  const webhookSecrets = value('PADDLE_WEBHOOK_SECRETS').split(',').map((one) => one.trim()).filter(Boolean);
  if (webhookSecrets.length === 0 || webhookSecrets.length > 2 || webhookSecrets.some((one) => one.length < 16)) {
    throw new Error('PADDLE_WEBHOOK_SECRETS holds the webhook destination\'s secret key, and the previous one while it changes.');
  }
  const prices: PaddleConfig['prices'] = {};
  for (const [name, plan, billingInterval] of [
    ['PADDLE_PRICE_BUILDER_MONTH', 'builder', 'month'],
    ['PADDLE_PRICE_BUILDER_YEAR', 'builder', 'year'],
    ['PADDLE_PRICE_PRO_MONTH', 'pro', 'month'],
    ['PADDLE_PRICE_PRO_YEAR', 'pro', 'year'],
  ] as const) {
    const id = value(name);
    if (!PRICE.test(id)) throw new Error(`${name} is missing or is not a Paddle price id (pri_...).`);
    if (prices[id]) throw new Error(`${name} names the same price as another plan.`);
    prices[id] = { plan, billingInterval };
  }
  const foundingDiscounts = ['PADDLE_FOUNDING_DISCOUNT_MONTH', 'PADDLE_FOUNDING_DISCOUNT_YEAR'].map(value).filter(Boolean);
  for (const id of foundingDiscounts) if (!DISCOUNT.test(id)) throw new Error('PADDLE_FOUNDING_DISCOUNT_MONTH and PADDLE_FOUNDING_DISCOUNT_YEAR name Paddle discount ids (dsc_...).');
  const dev = value('PADDLE_DEV_URL');
  if (dev) {
    if (env.NODE_ENV === 'production') throw new Error('PADDLE_DEV_URL is for tests and local demos. Remove it in production.');
    // Paddle's key goes wherever this points: only to this machine.
    if (!onThisMachine(dev)) throw new Error('PADDLE_DEV_URL must be an address on this machine, such as http://127.0.0.1:4650.');
  }
  const apiUrl = dev || (world === 'sandbox' ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com');
  return { env: world, apiKey, apiUrl: apiUrl.replace(/\/+$/, ''), webhookSecrets, prices, foundingDiscounts };
}

const STATUS: Record<string, SubscriptionStatus> = { active: 'active', trialing: 'active', past_due: 'past_due', paused: 'paused', canceled: 'canceled' };
const ADJUSTMENT_ACTIONS = ['refund', 'credit', 'chargeback', 'chargeback_reverse', 'chargeback_warning', 'chargeback_warning_reverse', 'credit_reverse'] as const;
const ADJUSTMENT_STATUSES = ['pending_approval', 'approved', 'rejected', 'reversed'] as const;

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const date = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? at : null;
};
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Paddle's subscription entity in Builtiz's words. Throws `ProviderError('refused')` for one that is not its shape. */
export function readSubscription(data: unknown, prices: PaddleConfig['prices']): ProviderSubscription {
  const sub = record(data);
  const id = text(sub.id);
  const customerId = text(sub.customer_id);
  const status = STATUS[String(sub.status)];
  const updatedAt = date(sub.updated_at);
  if (!id || !SUBSCRIPTION_ID.test(id) || !customerId || !status || !updatedAt) throw new ProviderError('refused', 'a subscription not in Paddle\'s shape');
  // The account id is the one Builtiz's server put in the checkout's custom data (pull request 4), copied to the subscription.
  const named = text(record(sub.custom_data).account_id);
  const accountId = named && ACCOUNT_ID.test(named.toLowerCase()) ? named.toLowerCase() : null;
  const items = Array.isArray(sub.items) ? sub.items.map(record) : [];
  // The item that is one of Builtiz's four prices, else the first recurring one (which `priceOf` then refuses).
  const priceIds = items.filter((item) => item.recurring !== false).map((item) => text(record(item.price).id)).filter((one): one is string => one !== null);
  const priceId = priceIds.find((one) => prices[one]) ?? priceIds[0] ?? null;
  const change = record(sub.scheduled_change);
  const endsAt = change.action === 'cancel' ? date(change.effective_at) : null;
  return {
    id,
    customerId,
    accountId,
    status,
    priceId,
    currentPeriodStartsAt: date(record(sub.current_billing_period).starts_at),
    currentPeriodEndsAt: date(record(sub.current_billing_period).ends_at),
    stoppedAt: status === 'paused' || status === 'canceled' ? stopOf(date(sub.paused_at), date(sub.canceled_at), updatedAt) : null,
    endsAt,
    discountId: text(record(sub.discount).id),
    discountEndsAt: date(record(sub.discount).ends_at),
    updatedAt,
  };
}

/**
 * When an ended plan stopped: the earlier of the pause and the cancel (paused, then canceled while paused, stopped at
 * the pause, as the job keeps it), else the state's own time. Paddle's docs say `paused_at` is null when not paused,
 * but not whether a resume empties it, so only an ended plan has a stop, and the job treats a pause older than a
 * running row's stored state as stale (paused, resumed, then canceled: `applyState`).
 */
function stopOf(pausedAt: Date | null, canceledAt: Date | null, updatedAt: Date): Date {
  if (pausedAt && canceledAt) return pausedAt < canceledAt ? pausedAt : canceledAt;
  return canceledAt ?? pausedAt ?? updatedAt;
}

const AMOUNT = /^\d{1,18}$/;
const amount = (value: unknown): bigint | null => (typeof value === 'string' && AMOUNT.test(value) ? BigInt(value) : null);

/**
 * Paddle's transaction entity, read with its adjustments (`include=adjustments`), in Builtiz's words: what was paid
 * (`details.totals.grand_total`) and what approved refunds gave back (each one's `totals.total`), in the currency's
 * smallest unit. Throws `ProviderError('refused')` for one that is not its shape. The field names are checked on the
 * sandbox (pull request body, "Risks").
 */
export function readTransaction(data: unknown): ProviderTransaction {
  const txn = record(data);
  const id = text(txn.id);
  const paid = amount(record(record(txn.details).totals).grand_total);
  if (!id || !TRANSACTION_ID.test(id) || paid === null) throw new ProviderError('refused', 'a transaction not in Paddle\'s shape');
  const subscriptionId = text(txn.subscription_id);
  let refunded = 0n;
  for (const one of Array.isArray(txn.adjustments) ? txn.adjustments.map(record) : []) {
    if (one.action !== 'refund' || one.status !== 'approved') continue;
    const total = amount(record(one.totals).total);
    if (total === null) throw new ProviderError('refused', 'a refund not in Paddle\'s shape');
    refunded += total;
  }
  return {
    id,
    subscriptionId: subscriptionId && SUBSCRIPTION_ID.test(subscriptionId) ? subscriptionId : null,
    periodEndsAt: date(record(txn.billing_period).ends_at),
    paid,
    refunded,
  };
}

/** Paddle's adjustment entity in Builtiz's words: the same reading for a webhook's and for a listed one. */
export function readAdjustment(data: Record<string, unknown>): AdjustmentFacts {
  const subscriptionId = text(data.subscription_id);
  const transactionId = text(data.transaction_id);
  return {
    subscriptionId: subscriptionId && SUBSCRIPTION_ID.test(subscriptionId) ? subscriptionId : null,
    action: (ADJUSTMENT_ACTIONS as readonly string[]).includes(String(data.action)) ? (data.action as (typeof ADJUSTMENT_ACTIONS)[number]) : 'other',
    status: (ADJUSTMENT_STATUSES as readonly string[]).includes(String(data.status)) ? (data.status as (typeof ADJUSTMENT_STATUSES)[number]) : 'other',
    type: data.type === 'full' || data.type === 'partial' ? data.type : null,
    transactionId: transactionId && TRANSACTION_ID.test(transactionId) ? transactionId : null,
  };
}

/**
 * A subscription's approved refunds and chargebacks from `GET /adjustments` (its filters and its most per answer, 50:
 * developer.paddle.com/api-reference/adjustments/list-adjustments, read 13 Dec 2026). The filters are asked for and
 * never trusted: only an item that itself names the subscription, an action and a status asked for is kept.
 */
export function readAdjustments(data: unknown, subscriptionId: string): ProviderAdjustment[] {
  if (!Array.isArray(data)) throw new ProviderError('refused', 'adjustments not in Paddle\'s shape');
  const kept: ProviderAdjustment[] = [];
  for (const one of data.map(record)) {
    const facts = readAdjustment(one);
    if (facts.subscriptionId !== subscriptionId || facts.status !== 'approved' || (facts.action !== 'refund' && facts.action !== 'chargeback')) continue;
    const at = date(one.updated_at) ?? date(one.created_at);
    if (!at) throw new ProviderError('refused', 'an adjustment not in Paddle\'s shape');
    kept.push({ ...facts, at });
  }
  return kept;
}

/** A real event's id: `evt_` and 26 characters. */
const EVENT_ID = /^evt_[a-z0-9]{26}$/;
/**
 * A simulated event's id, from Paddle's webhook simulator: a "Simulation run event", `ntfsimevt_` and 26 characters
 * (developer.paddle.com/api-reference/about/paddle-ids, "ID prefixes", read 8 Dec 2026; the simulator's own page
 * shows `"event_id":"ntfsimevt_…"` in a delivery, developer.paddle.com/webhooks/test-webhooks). Paddle signs these
 * with the destination's secret, "just like real events" (same page).
 */
const SIMULATED_EVENT_ID = /^ntfsimevt_[a-z0-9]{26}$/;

/**
 * A webhook's body in Builtiz's words, or why it is not one. `env`: the world this copy is in. A simulated event (its
 * id's prefix) is read only on the sandbox; on live it is refused as a bad id, so nothing but Paddle's real events
 * reaches the job there.
 */
export function readPaddleEnvelope(rawBody: Buffer, env: ProviderEnv): ReadEnvelope {
  let body: Record<string, unknown>;
  try {
    body = record(JSON.parse(rawBody.toString('utf8')));
  } catch {
    return { ok: false, why: 'not JSON' };
  }
  const eventId = text(body.event_id);
  const eventType = text(body.event_type);
  const occurredAt = date(body.occurred_at);
  const simulated = env === 'sandbox' && !!eventId && SIMULATED_EVENT_ID.test(eventId);
  if (!eventId || !(EVENT_ID.test(eventId) || simulated)) return { ok: false, why: 'bad id' };
  if (!eventType || eventType.length > 100) return { ok: false, why: 'no type' };
  if (!occurredAt) return { ok: false, why: 'no date' };
  const data = record(body.data);
  let event: ProviderEvent = { kind: 'ignored' };
  if (eventType.startsWith('subscription.')) {
    const id = text(data.id);
    const transactionId = eventType === 'subscription.created' ? text(data.transaction_id) : null;
    if (id && SUBSCRIPTION_ID.test(id)) {
      event = { kind: 'subscription', subscriptionId: id, ...(transactionId && TRANSACTION_ID.test(transactionId) ? { transactionId } : {}) };
    }
  } else if (eventType === 'transaction.completed') {
    const transactionId = text(data.id);
    if (transactionId && TRANSACTION_ID.test(transactionId)) event = { kind: 'checkout', transactionId };
  } else if (eventType === 'adjustment.created' || eventType === 'adjustment.updated') {
    event = { kind: 'adjustment', ...readAdjustment(data) };
  }
  return { ok: true, envelope: { eventId, eventType, occurredAt, event, simulated } };
}

function matchesCheckoutPrice(value: unknown, priceId: string, plan: PaidPlan, interval: BillingInterval): boolean {
  const price = record(value);
  const base = record(price.unit_price);
  const cycle = record(price.billing_cycle);
  return price.id === priceId && price.status === 'active' && base.currency_code === 'USD' &&
    base.amount === String(PLAN_PRICES_USD[plan][interval] * 100) &&
    cycle.interval === interval && cycle.frequency === 1 && price.trial_period === null;
}

function completedLink(transaction: Record<string, unknown>): CompletedCheckout | null {
  if (transaction.status !== 'completed') return null;
  const subscriptionId = text(transaction.subscription_id);
  const customerId = text(transaction.customer_id);
  return subscriptionId && SUBSCRIPTION_ID.test(subscriptionId) && customerId && /^ctm_[a-z0-9]{26}$/.test(customerId)
    ? { subscriptionId, customerId }
    : null;
}

function checkoutIsOpen(transaction: Record<string, unknown>): boolean {
  return transaction.status === 'draft' || transaction.status === 'ready';
}

function hasNoPaymentAttempts(transaction: Record<string, unknown>): boolean {
  // Paddle returns the payment attempt history even when the checkout has no customer ID.
  return Array.isArray(transaction.payments) && transaction.payments.length === 0;
}

function checkoutMatchesSelection(transaction: Record<string, unknown>, priceId: string, plan: PaidPlan, interval: BillingInterval): boolean {
  const items = transaction.items;
  const lines = record(transaction.details).line_items;
  if (transaction.currency_code !== 'USD' || transaction.collection_mode !== 'automatic' ||
      transaction.discount_id !== null || !Array.isArray(items) || items.length !== 1 ||
      !Array.isArray(lines) || lines.length !== 1) return false;
  const item = record(items[0]);
  const line = record(lines[0]);
  return item.quantity === 1 && matchesCheckoutPrice(item.price, priceId, plan, interval) &&
    line.price_id === priceId && line.quantity === 1 && line.proration === null &&
    record(line.unit_totals).subtotal === String(PLAN_PRICES_USD[plan][interval] * 100);
}

/** How long one call to Paddle may take: the job is tried again after. */
const CALL_MS = 15_000;

export function paddleProvider(config: PaddleConfig, fetchImpl: typeof fetch = fetch): BillingProvider & SandboxCheckoutProvider {
  async function call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
    let answer: Response;
    try {
      answer = await fetchImpl(`${config.apiUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${config.apiKey}`, 'paddle-version': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(CALL_MS),
        redirect: 'error',
      });
    } catch (error) {
      throw new ProviderError('retry', `paddle ${method} unreachable: ${error instanceof Error ? error.name : 'error'}`);
    }
    let json: Record<string, unknown> = {};
    try {
      json = record(await answer.json());
    } catch {
      // An answer that is not JSON (a proxy's page): only its status is read.
    }
    // Only the status and Paddle's code are logged: answers hold the person's email and address.
    const code = text(record(json.error).code) ?? 'none';
    if (answer.ok) return json.data;
    if (answer.status === 404 || code === 'not_found') throw new ProviderError('not_found', `paddle ${method} 404 ${code}`, 404);
    // Busy or down; a key just rotated or revoked (401, 403); a subscription locked for a moment (409): tried again,
    // never set aside for good after Paddle already had its 200. A "try again" is only logged, except a 401 or 403:
    // the key needs a person, so the job reports it to Sentry at once (`workBillingEvent`).
    if (answer.status === 429 || answer.status >= 500 || answer.status === 401 || answer.status === 403 || answer.status === 409) {
      throw new ProviderError('retry', `paddle ${method} ${answer.status} ${code}`, answer.status);
    }
    throw new ProviderError('refused', `paddle ${method} ${answer.status} ${code}`, answer.status);
  }

  const checkedId = (id: string, shape = SUBSCRIPTION_ID) => {
    if (!shape.test(id)) throw new ProviderError('refused', 'not a Paddle id of the expected shape');
    return id;
  };
  const subscription = async (id: string) => readSubscription(await call('GET', `/subscriptions/${checkedId(id)}`), config.prices);

  const checkoutPriceId = (plan: PaidPlan, interval: BillingInterval): string => {
    const id = Object.entries(config.prices).find(([, sold]) => sold.plan === plan && sold.billingInterval === interval)?.[0];
    if (!id || !PRICE.test(id)) throw new CheckoutPriceError();
    return id;
  };

  async function verifySandboxCheckoutPrice(plan: PaidPlan, billingInterval: BillingInterval): Promise<string> {
    if (config.env !== 'sandbox' && !(config.env === 'live' && PAID_CHECKOUT_READY)) throw new ProviderError('refused', 'checkout unavailable');
    const price = checkoutPriceId(plan, billingInterval);
    const catalogPrice = await call('GET', `/prices/${price}`).catch(() => { throw new CheckoutPriceError(); });
    if (!matchesCheckoutPrice(catalogPrice, price, plan, billingInterval)) throw new CheckoutPriceError();
    return price;
  }

  const transactionPath = (id: string) => `/transactions/${checkedId(id, TRANSACTION_ID)}`;
  async function readCheckout(id: string): Promise<Record<string, unknown>> {
    const transaction = record(await call('GET', transactionPath(id)));
    if (transaction.id !== id) throw new ProviderError('refused', 'Paddle returned a different checkout');
    return transaction;
  }
  async function inspectCheckout(
    id: string, accountId: string, plan: PaidPlan, interval: BillingInterval,
  ): Promise<Exclude<SandboxCheckoutStatus, 'restart'> | { restartCustomer: string }> {
    if (config.env !== 'sandbox' && !(config.env === 'live' && PAID_CHECKOUT_READY)) throw new ProviderError('refused', 'checkout unavailable');
    const transaction = await readCheckout(id);
    // A completed transaction is bound by its provider-issued subscription and customer ids. The caller must
    // match both to a verified, ended subscription for its own account before allowing another checkout.
    if (transaction.status === 'completed') {
      const link = completedLink(transaction);
      return link ? { state: 'completed', ...link } : 'processing';
    }
    if (record(transaction.custom_data).account_id !== accountId) {
      throw new ProviderError('refused', 'Paddle returned a different checkout');
    }
    if (transaction.status === 'canceled') return 'canceled';
    if (transaction.status === 'paid') return 'processing';
    if (!checkoutIsOpen(transaction) || transaction.subscription_id !== null ||
        !checkoutMatchesSelection(transaction, checkoutPriceId(plan, interval), plan, interval)) {
      throw new CheckoutTermsError();
    }
    if (transaction.customer_id === null) {
      if (!hasNoPaymentAttempts(transaction)) throw new CheckoutTermsError();
      return 'open';
    }
    // Never reopen a checkout with saved payer details. Only an unpaid ready
    // transaction may be discarded, after explicit confirmation and a fresh read.
    const customer = text(transaction.customer_id);
    if (transaction.status !== 'ready' || !customer || !/^ctm_[a-z0-9]{26}$/.test(customer) ||
        !Array.isArray(transaction.payments) || !transaction.payments.every((entry) => {
          const attempt = record(entry);
          // A decline is final for that attempt. Never cancel an authorization, a
          // bank check, an unknown result, or a payment awaiting authentication.
          return attempt.status === 'error' && attempt.captured_at === null &&
            (attempt.error_code === 'declined' || attempt.error_code === 'not_enough_balance');
        })) throw new CheckoutTermsError();
    return { restartCustomer: customer };
  }

  return {
    provider: 'paddle',
    env: config.env,
    verifySandboxCheckoutPrice,
    async startSandboxCheckout(accountId, plan, billingInterval) {
      const price = await verifySandboxCheckoutPrice(plan, billingInterval);
      const transaction = record(await call('POST', '/transactions', {
        collection_mode: 'automatic',
        items: [{ price_id: price, quantity: 1 }],
        custom_data: { account_id: accountId },
      }));
      const id = text(transaction.id);
      if (!id || !TRANSACTION_ID.test(id) || record(transaction.custom_data).account_id !== accountId ||
          transaction.customer_id !== null || transaction.subscription_id !== null || !checkoutIsOpen(transaction) ||
          !hasNoPaymentAttempts(transaction) || !checkoutMatchesSelection(transaction, price, plan, billingInterval)) {
        // Paddle may already have saved the transaction. Keep the reservation for reconciliation.
        throw new ProviderError('retry', 'Paddle created an unreadable checkout');
      }
      return id;
    },
    async completedCheckout(id) {
      const transaction = await readCheckout(id);
      if (transaction.status === 'canceled') return 'canceled';
      const link = completedLink(transaction);
      if (!link) return null;
      const items = transaction.items;
      const item = Array.isArray(items) && items.length === 1 ? record(items[0]) : {};
      const priceId = text(record(item.price).id);
      if (transaction.collection_mode !== 'automatic' || item.quantity !== 1 || !priceId || !PRICE.test(priceId)) {
        throw new ProviderError('refused', 'Paddle returned checkout terms Builtiz cannot bind');
      }
      return { ...link, priceId };
    },
    async sandboxCheckoutStatus(transactionId, accountId, plan, interval) {
      const state = await inspectCheckout(transactionId, accountId, plan, interval);
      return typeof state === 'object' && 'restartCustomer' in state ? 'restart' : state;
    },
    async cancelSandboxCheckout(transactionId, accountId, plan, interval, expected) {
      const state = await inspectCheckout(transactionId, accountId, plan, interval);
      if (state === 'processing' || state === 'canceled') return state;
      if (typeof state === 'object' && 'state' in state) return 'processing';
      const customer = state === 'open' ? null : state.restartCustomer;
      if (expected && expected !== (customer ? 'restart' : 'open')) throw new CheckoutTermsError();
      // Paddle has no conditional cancellation. Re-read ownership, terms and links directly before the PATCH.
      // A payment that completed concurrently makes it ineligible for this update.
      const canceled = record(await call('PATCH', transactionPath(transactionId), { status: 'canceled' }));
      if (canceled.id !== transactionId || record(canceled.custom_data).account_id !== accountId ||
          canceled.status !== 'canceled' || canceled.customer_id !== customer || canceled.subscription_id !== null) {
        throw new ProviderError('retry', 'Paddle did not confirm cancellation of the abandoned checkout');
      }
      return 'canceled';
    },
    readEnvelope: (rawBody) => readPaddleEnvelope(rawBody, config.env),
    subscription,
    async cancelNow(id) {
      try {
        return readSubscription(await call('POST', `/subscriptions/${checkedId(id)}/cancel`, { effective_from: 'immediately' }), config.prices);
      } catch (error) {
        // Paddle refuses to cancel a subscription that is canceled already (whatever status it answers): read it, and
        // if it is, that is done; otherwise the refusal stands.
        if (error instanceof ProviderError && error.kind !== 'not_found') {
          const now = await subscription(id).catch(() => undefined);
          if (now?.status === 'canceled') return now;
        }
        throw error;
      }
    },
    async transaction(id) {
      return readTransaction(await call('GET', `/transactions/${checkedId(id, TRANSACTION_ID)}?include=adjustments`));
    },
    async adjustments(subscriptionId) {
      const id = checkedId(subscriptionId);
      const query = new URLSearchParams({ subscription_id: id, action: 'refund,chargeback', status: 'approved', per_page: '50' });
      return readAdjustments(await call('GET', `/adjustments?${query.toString()}`), id);
    },
    priceOf(priceId) {
      return config.prices[priceId] ?? null;
    },
    isFounding(discountId) {
      return config.foundingDiscounts.includes(discountId);
    },
  };
}

/**
 * The provider for the API and the worker, from the environment, when BILLING is on. Undefined when it is off. Throws
 * (and the process does not start) when a key is missing or of the other world: billing on with no way to read the
 * provider would leave plans stale without a sign.
 */
export function loadBillingProvider(env: Record<string, string | undefined>, mode: ProviderEnv | 'free' | undefined): { provider: BillingProvider & SandboxCheckoutProvider; webhookSecrets: string[] } | undefined {
  if (!mode || mode === 'free') return undefined;
  const config = readPaddle(env, mode);
  return { provider: paddleProvider(config), webhookSecrets: config.webhookSecrets };
}
