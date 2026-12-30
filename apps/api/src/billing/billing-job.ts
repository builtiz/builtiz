import { mayPublish } from '../deletion-hold.js';
import { xCountsAsLinkPost } from '@builtiz/connectors';
import { accounts, billingEvents, checkoutTransactions, inTransaction, posts, sandboxCheckouts, subscriptions, type Database, type TxDatabase } from '@builtiz/db';
import type { Queue, SqlExecutor } from '@builtiz/queue';
import { and, asc, desc, eq, exists, gt, gte, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { afterCommit } from '../analytics-events.js';
import { codeOf } from '../delete-account.js';
import { reportError } from '../error-reports.js';
import { releasePlanHoldsIn } from '../networks/social-accounts.js';
import { accountsWithPlanHoldAhead, endedCheckout, graceEndedWithPostsWaiting, lockPlan, mayStillPost, planMonth, postImageCount, type Billing, type PlanInForce } from './plans.js';
import { ProviderError, type BillingProvider, type ProviderSubscription, type ProviderTransaction } from './provider.js';
import { reportRevenue, type RevenueChange } from './revenue-events.js';

/**
 * The work of a payment provider's webhook, queued by the route once the event is recorded (`billing_events`,
 * `received`). The event's body is never trusted for state: the job asks the provider for the subscription's current
 * state and writes it only when newer than what is stored (`provider_updated_at`), so repeats, events out of order
 * and two jobs at once all end on the newest state. Then the account's waiting posts follow the plan in force
 * (`settlePlanPosts`). Stress cases 1, 5 to 11 and 22 (`docs/research/2026-12-08-billing/stress-cases.md`).
 */
export interface BillingDeps {
  db: Database;
  queue: Pick<Queue, 'schedulePublish'>;
  billing: Billing;
  provider: BillingProvider;
  /** Where what needs a person goes: Sentry (`reportBillingAlarm`) unless a test listens. */
  alarm?: Alarm;
  /** Legacy billing fixtures predate server-issued transactions. The worker never enables this. */
  allowFixtureSandboxAccount?: boolean;
  /** The wait before a settle that yielded is tried again (`overAMoment`). Only tests pass one: a barrier, not time. */
  pause?: (ms: number) => Promise<void>;
}

/**
 * What in billing needs a person, each reported to Sentry by its code alone (`error-reports.ts` sends no message): no
 * person's data, no key. The sentence is for the log.
 */
export const BILLING_ALARMS = {
  BILLING_KEY_REFUSED: "Paddle refused Builtiz's API key (401 or 403): check PADDLE_API_KEY and its permissions",
  BILLING_EVENT_ENVIRONMENT: 'a payment event is waiting for a different billing environment. Check the API and worker settings and drain outdated workers before taking payments',
  BILLING_EVENT_STUCK: 'a webhook event is still not applied 2 hours after it came: its job keeps failing, and is tried for a day',
  BILLING_EVENT_UNREADABLE: 'Paddle signed a webhook event that could not be read (its body, or a subscription event whose id is not in the known shape): it changed nothing; if Paddle changed a shape, every event ends this way. Paddle sends a refused body again, so one such event is reported once per delivery',
  BILLING_EVENT_ABANDONED: 'a webhook event is still not applied 4 days after it came: the sweep no longer queues it',
  BILLING_SECOND_SUBSCRIPTION: 'a second subscription for one account needs attention at Paddle: verify cancellation and refund status in the dashboard',
  BILLING_UNMATCHED: 'a subscription that is not canceled matches no account: find it in the dashboard',
  BILLING_SET_ASIDE: 'a webhook event was set aside for good (a price Builtiz does not sell, a refund with no transaction ID, or Paddle refused or does not have what it names): check the payment and plan',
  BILLING_UNSOLD_PRICE: 'a stored subscription changed to a price Builtiz does not sell: its plan is kept; check the price settings',
  BILLING_EVENT_MISSED: 'the sweep restored a missing plan or corrected an overdue plan: a webhook was lost or is late',
  BILLING_CHECKOUT_UNBOUND: 'a checkout reservation has no transaction after five minutes. Reconcile it with Paddle before allowing another attempt',
  BILLING_CHECKOUT_NOT_READ: 'an outstanding checkout older than four days could not be read: check its transaction in Paddle before granting a plan',
  BILLING_PLAN_NOT_READ: 'a stored plan that is not canceled could not be read from Paddle (it does not have it, refused, or kept failing for 6 hours): the plan is kept as stored; check the key is of the right Paddle account',
  BILLING_WEBHOOK_CLOCK: "two webhooks Paddle signed at different times were refused for their age within an hour: the API's clock and Paddle's differ by more than the signature window, and every webhook is refused until the clock is set right; the log has the seconds",
  BILLING_REFUND_MISSED: 'the sweep found an approved refund or chargeback Builtiz had not applied, and ended the subscription at Paddle: its webhook was lost or is over an hour late',
  BILLING_REFUNDS_NOT_READ: "a running plan's refunds and chargebacks could not be read from Paddle (refused: the key needs the permission to read adjustments; or a refund with no transaction ID; a payment it does not have; or failing for 6 hours), or its cancel after one was refused: a refunded plan may still be paid",
} as const;
export type BillingAlarmCode = keyof typeof BILLING_ALARMS;
/** Answers `dropped` when the alarm was not sent (the reports' per-minute limit): what is said once is then said again. */
export type Alarm = (code: BillingAlarmCode) => unknown;

/** Each alarm under its own route, so a burst of one (a revoked key on every event) never hides the others. */
const ALARM_ROUTE: Record<BillingAlarmCode, string> = {
  BILLING_KEY_REFUSED: 'billing-key',
  BILLING_EVENT_ENVIRONMENT: 'billing-event-environment',
  BILLING_EVENT_STUCK: 'billing-stuck',
  BILLING_EVENT_UNREADABLE: 'billing-unreadable',
  BILLING_EVENT_ABANDONED: 'billing-abandoned',
  BILLING_SECOND_SUBSCRIPTION: 'billing-second',
  BILLING_UNMATCHED: 'billing-unmatched',
  BILLING_SET_ASIDE: 'billing-set-aside',
  BILLING_UNSOLD_PRICE: 'billing-unsold-price',
  BILLING_EVENT_MISSED: 'billing-missed',
  BILLING_CHECKOUT_UNBOUND: 'billing-checkout-unbound',
  BILLING_CHECKOUT_NOT_READ: 'billing-checkout-not-read',
  BILLING_PLAN_NOT_READ: 'billing-not-read',
  BILLING_WEBHOOK_CLOCK: 'billing-clock',
  BILLING_REFUND_MISSED: 'billing-refund-missed',
  BILLING_REFUNDS_NOT_READ: 'billing-refunds-not-read',
};

export class BillingAlarm extends Error {
  constructor(readonly code: BillingAlarmCode) {
    super(BILLING_ALARMS[code]);
    this.name = 'BillingAlarm';
  }
}

/**
 * Logs the alarm and reports it to Sentry (with `SENTRY_DSN`). A repeat is sent too (`each`): the same alarm twice in
 * a row may be two people, and Sentry's SDK would drop the second as a repeat, however much later it came. The limit
 * of 10 a minute per alarm code still holds: past it the alarm is only in the log, and the answer is `dropped`, so the
 * sweep's once-per-plan alarms are said again the next sweep. An alarm of an event's job that is dropped is not said
 * again (its line and the count of the dropped are in the log).
 */
export const reportBillingAlarm = (
  code: BillingAlarmCode,
  where: 'worker' | 'api' = 'worker',
  localReference?: string,
): 'dropped' | undefined => {
  console.error(`[billing] ${BILLING_ALARMS[code]} (${code})`);
  return reportError(new BillingAlarm(code), { where, route: ALARM_ROUTE[code], each: true }, localReference);
};

const BILLING_DIAGNOSTICS = {
  second_subscription_needs_review: '[billing] a second subscription needs attention at the provider. Verify cancellation and refund status',
  event_set_aside: '[billing] a payment event was set aside',
  event_simulated: '[billing] event simulated: not applied',
  subscription_account_changed: '[billing] a subscription names another account now: kept on its own',
  subscription_unmatched: '[billing] a subscription matches no account: nothing changed',
  subscription_price_unknown: '[billing] a subscription has a price Builtiz does not sell: nothing changed',
  subscription_price_removed: '[billing] a subscription has a price Builtiz does not sell now: its plan is kept, its status follows',
  plan_recovered: '[billing] a stored plan was behind the provider and was brought up to date',
  plan_read_failed: '[billing] a stored plan could not be read from the provider; it stays as stored',
  refund_read_failed: '[billing] refunds could not be read or a cancellation was refused; it will be checked again',
  refund_found: '[billing] an unrecorded refund or chargeback ended a plan at the provider',
} as const;

export const billingDiagnostic = (event: keyof typeof BILLING_DIAGNOSTICS): string => BILLING_DIAGNOSTICS[event];

const dropped = (answer: unknown): boolean => answer === 'dropped';

type Outcome = 'applied' | 'older' | 'unmatched' | 'refused' | 'ignored';

/** What the route read from the event's body when it came, kept with the event for the job. */
export type EventDetail = (
  | { kind: 'subscription'; transactionId?: string }
  | { kind: 'checkout'; transactionId: string }
  | { kind: 'adjustment'; action: string; status: string; type: string | null; transactionId?: string | null }
  | { kind: 'ignored' }
) & {
  /** Sent by Paddle's simulator (sandbox only): read through to Paddle, never applied. */
  simulated?: true;
};

/**
 * Works one recorded event. Throws on a provider that cannot be reached now, so the queue tries again. The event is
 * marked done only once everything it causes is done (the subscription written and the account's posts settled), so
 * a crash or a failure in between leaves it `received`, and the next try finishes it: writing the same state again
 * changes nothing, and settling is idempotent.
 */
export async function workBillingEvent(deps: BillingDeps, billingEventId: string): Promise<Outcome | 'done_before'> {
  const [event] = await deps.db.select().from(billingEvents).where(eq(billingEvents.id, billingEventId));
  if (!event || event.outcome !== 'received') return 'done_before';
  const finish = async (outcome: Outcome, accountId: string | null = null) => {
    await deps.db
      .update(billingEvents)
      .set({ outcome, accountId, doneAt: sql`now()` })
      .where(and(eq(billingEvents.id, billingEventId), eq(billingEvents.outcome, 'received')));
    return outcome;
  };
  // During a rollout an old worker can claim another environment's job from the shared queue.
  // Preserve the signed receipt so a compatible worker can retry it or handle redelivery.
  if (event.provider !== deps.provider.provider || event.providerEnv !== deps.provider.env || event.providerEnv !== deps.billing.mode) {
    (deps.alarm ?? reportBillingAlarm)('BILLING_EVENT_ENVIRONMENT');
    throw new ProviderError('retry', 'payment event needs a worker in its own billing environment');
  }
  const detail = (event.detail ?? { kind: 'ignored' }) as EventDetail;
  const subscriptionId = event.providerSubscriptionId;
  const from: EventSource = { id: billingEventId, eventType: event.eventType, occurredAt: event.occurredAt };
  try {
    if (detail.simulated) {
      // A simulation tests the path, never a plan: its data is a sample, or whatever was typed in Paddle's simulator, so
      // it may name a real subscription, or claim a chargeback that never happened. Paddle is asked, as for any event
      // (a sample subscription it does not have is set aside below), and nothing is written or canceled either way. Its
      // outcome is `refused` (or `ignored`), logged "simulated: not applied", and `detail.simulated` marks its row.
      if (subscriptionId) await deps.provider.subscription(subscriptionId);
      console.log(billingDiagnostic('event_simulated'));
      return finish(subscriptionId ? 'refused' : 'ignored');
    }
    if ((detail.kind === 'checkout' || detail.kind === 'subscription') && detail.transactionId) {
      const verified = await checkoutSubscription(deps, detail.transactionId, subscriptionId);
      if (verified === 'pending') throw new ProviderError('retry', 'Paddle has not confirmed the completed checkout');
      if (verified === 'canceled') throw new ProviderError('refused', 'Paddle canceled the checkout');
      if (verified) {
        const done = await applyState(deps, verified.state, from, 0, () => {
          logCheckoutApplied(verified.reference, 'webhook');
        }, verified.binding);
        return finish(done.outcome, done.accountId);
      }
    }
    if (detail.kind === 'subscription' && subscriptionId) {
      const state = await deps.provider.subscription(subscriptionId);
      const done = await applyState(deps, state, from);
      return finish(done.outcome, done.accountId);
    }
    if (detail.kind === 'adjustment' && subscriptionId) {
      // The current period's payment refunded in full, or a chargeback, approved: the plan ends at once (stress cases 9 and 10).
      const state = await endedBy(deps, detail, subscriptionId);
      if (state) {
        const done = await writeEnded(deps, state, from);
        return finish(done.outcome === 'older' ? 'applied' : done.outcome, done.accountId);
      }
    }
    return finish('ignored');
  } catch (error) {
    // The key refused: tried again like any "try again", and reported at once, since only a person can fix it.
    if (error instanceof ProviderError && (error.status === 401 || error.status === 403)) (deps.alarm ?? reportBillingAlarm)('BILLING_KEY_REFUSED');
    if (error instanceof ProviderError && error.kind !== 'retry') {
      // A subscription the provider does not have, or an answer it refused: final, and logged. For a real event that
      // needs a person (Register 13 Dec 2026, 18): someone may be paying, and a key of another Paddle account answers
      // this for every event. A simulated event names a sample the provider never has: expected, so not reported.
      console.log(billingDiagnostic('event_set_aside'));
      if (!detail.simulated) (deps.alarm ?? reportBillingAlarm)('BILLING_SET_ASIDE');
      return finish('refused');
    }
    throw error;
  }
}

/**
 * A signed event locates a transaction. The ledger proves who opened it and fresh provider reads prove what it paid
 * for. Provider custom data and subscription ids in the event cannot move a payment to another account.
 */
async function checkoutSubscription(deps: BillingDeps, transactionId: string, expectedSubscriptionId: string | null) {
  const { db, provider, billing } = deps;
  const [checkout] = await db.select().from(checkoutTransactions).where(and(
    eq(checkoutTransactions.provider, provider.provider),
    eq(checkoutTransactions.providerEnv, provider.env),
    eq(checkoutTransactions.providerTransactionId, transactionId),
  ));
  if (!checkout) return null;
  if (billing.accounts && !billing.accounts.includes(checkout.accountId)) {
    throw new ProviderError('refused', 'the checkout account is outside the sandbox');
  }
  const completed = await provider.completedCheckout(transactionId);
  if (!completed) return 'pending' as const;
  if (completed === 'canceled') return 'canceled' as const;
  if (expectedSubscriptionId !== null && completed.subscriptionId !== expectedSubscriptionId) {
    throw new ProviderError('refused', 'the checkout points to a different subscription');
  }
  const state = await provider.subscription(completed.subscriptionId);
  if (state.id !== completed.subscriptionId || state.customerId !== completed.customerId) {
    throw new ProviderError('refused', 'the checkout and subscription identify different customers or subscriptions');
  }
  const sold = provider.priceOf(completed.priceId);
  let existingId: string | undefined;
  if (!sold || sold.plan !== checkout.plan || sold.billingInterval !== checkout.billingInterval || state.priceId !== completed.priceId) {
    // The original terms prove first ownership. Once bound, a later plan change or a retired price can make
    // the current subscription differ from the purchase. Only the same persisted binding can follow that change.
    const [known] = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(
      eq(subscriptions.provider, provider.provider),
      eq(subscriptions.providerEnv, provider.env),
      eq(subscriptions.providerSubscriptionId, state.id),
      eq(subscriptions.providerCustomerId, state.customerId),
      eq(subscriptions.accountId, checkout.accountId),
    )).limit(1);
    if (!known) throw new ProviderError('refused', 'the checkout and subscription do not match the plan selected');
    existingId = known.id;
  }
  return { state, binding: { accountId: checkout.accountId, existingId }, reference: checkout.reference };
}

function logCheckoutApplied(reference: string | null, source: 'webhook' | 'reconciliation'): void {
  if (reference) console.info(JSON.stringify({ event: 'checkout_applied', reference, source }));
}

/**
 * The provider's half of a refund or chargeback that may end a plan: the subscription ended there, as it
 * stands after. Null when the adjustment does not end the plan. Shared by the event's job and the sweep's read of
 * lost ones (`reconcilePlans`), so the two cannot differ.
 */
async function endedBy(deps: BillingDeps, detail: Extract<EventDetail, { kind: 'adjustment' }>, subscriptionId: string): Promise<ProviderSubscription | null> {
  const ending = await adjustmentToEndPlan(deps, detail, subscriptionId);
  if (!ending) return null;
  const { db, billing, provider } = deps;
  const [binding] = await db.select({
    accountId: subscriptions.accountId,
    customerId: subscriptions.providerCustomerId,
  }).from(subscriptions).where(and(
    eq(subscriptions.provider, provider.provider),
    eq(subscriptions.providerEnv, provider.env),
    eq(subscriptions.providerSubscriptionId, subscriptionId),
  ));
  // A refund can arrive before the checkout or subscription event establishes ownership. Retry without canceling.
  if (!binding) throw new ProviderError('retry', 'the adjustment is waiting for a local subscription binding');
  if (billing.accounts && !billing.accounts.includes(binding.accountId)) {
    throw new ProviderError('refused', 'the adjustment account is outside the sandbox');
  }
  // The adjustment and payment reads can take time. Verify the current identity immediately before canceling.
  const state = await provider.subscription(subscriptionId);
  if (state.id !== subscriptionId || state.customerId !== binding.customerId) {
    throw new ProviderError('refused', 'the adjustment subscription does not match its local binding');
  }
  if (ending.periodEndsAt) {
    // A renewal may have reached Paddle while the transaction or binding was being read. Compare the funded
    // period with the fresh subscription, then check the database clock again before sending the cancel.
    const periodEnds = ending.periodEndsAt.getTime();
    if (state.currentPeriodStartsAt && state.currentPeriodStartsAt.getTime() >= periodEnds) return null;
    const [clock] = await db.execute<{ now: Date }>(sql`select clock_timestamp() as now`).then((result) => result.rows);
    if (periodEnds <= new Date(clock!.now).getTime()) return null;
  }
  const ended = state.status === 'canceled' ? state : await canceled(provider, subscriptionId);
  if (ended.id !== subscriptionId || ended.customerId !== binding.customerId) {
    throw new ProviderError('refused', 'the canceled subscription does not match its local binding');
  }
  return ended;
}

/** Builtiz's half: the ended state written, the posts settled, and on live the refund counted once per subscription. */
async function writeEnded(deps: BillingDeps, state: ProviderSubscription, from: EventSource | null): Promise<Written> {
  const done = await applyState(deps, state, from);
  // Sent whatever the write found (the cancel's own event may have written it first): once per event, on live.
  const price = state.priceId ? deps.provider.priceOf(state.priceId) : null;
  if (deps.billing.mode === 'live' && done.accountId && price) {
    const accountId = done.accountId;
    // Seeded by the subscription: a refund's two approved events (created, then updated), and the sweep, send it once.
    afterCommit(() => reportRevenue(deps.db, { accountId, before: null, after: { plan: price.plan, status: 'canceled', billingInterval: price.billingInterval }, refunded: true, eventId: `refund:${state.id}` }));
  }
  return done;
}

/** Ends a subscription now at the provider; anything but a canceled state back is tried again. */
async function canceled(provider: BillingProvider, subscriptionId: string): Promise<ProviderSubscription> {
  const state = await provider.cancelNow(subscriptionId);
  if (state.status !== 'canceled') throw new ProviderError('retry', 'the provider answered the cancel with a state that is not canceled', 200);
  return state;
}

/**
 * Only these may end a plan: an approved refund, and an approved chargeback. A refund waiting for approval, a credit,
 * a chargeback's warning or a reversal changes nothing; after a reversal the person can choose a plan again.
 */
export function mayEndThePlan(detail: Extract<EventDetail, { kind: 'adjustment' }>): boolean {
  return (detail.action === 'refund' || detail.action === 'chargeback') && detail.status === 'approved';
}

const MISSING_REFUND_PAYMENT = 'the refund has no usable provider transaction ID';

/**
 * An approved adjustment that may end the plan. A chargeback does. A refund ends it only when the payment of the
 * period running now is refunded in full, whatever the refunds' types: partial refunds that add up to the whole
 * payment end it, and a full refund of an older period's payment does not (the period paid now still stands). The
 * payment is read from the provider with its approved refunds. Without its transaction ID, the period cannot be
 * verified, even for a full refund recorded before the webhook began storing that ID.
 */
async function adjustmentToEndPlan(
  deps: BillingDeps,
  detail: Extract<EventDetail, { kind: 'adjustment' }>,
  subscriptionId: string,
): Promise<{ periodEndsAt: Date | null } | null> {
  if (!mayEndThePlan(detail)) return null;
  if (detail.action === 'chargeback') return { periodEndsAt: null };
  if (!detail.transactionId) throw new ProviderError('refused', MISSING_REFUND_PAYMENT);
  const payment = await deps.provider.transaction(detail.transactionId);
  if (payment.subscriptionId !== subscriptionId || !payment.periodEndsAt) return null;
  // A full refund gives back the whole payment by itself; only partials are summed.
  if (detail.type !== 'full' && (payment.paid <= 0n || payment.refunded < payment.paid)) return null;
  // Ignore an older period before fetching the subscription, then recheck against the latest state.
  const [clock] = await deps.db.execute<{ now: Date }>(sql`select clock_timestamp() as now`).then((result) => result.rows);
  if (payment.periodEndsAt.getTime() <= new Date(clock!.now).getTime()) return null;
  return { periodEndsAt: payment.periodEndsAt };
}

/** The event a state was read for: its row (revenue events are seeded by it), its type and when it happened at the provider. */
interface EventSource {
  id: string;
  eventType: string;
  occurredAt: Date;
}

const UNIQUE_VIOLATION = '23505';

type Written = { outcome: Exclude<Outcome, 'ignored'>; accountId: string | null };
type CheckoutBinding = { accountId: string; existingId?: string };

/**
 * Writes the provider's current state of a subscription, if newer, then settles the account's waiting posts. A second live
 * subscription for an account (two checkouts) is the newcomer's to lose, but only after the other one is read from
 * the provider: one already ended there (its own event still on its way) is written first, and the newcomer stays
 * (stress case 5). A price Builtiz does not sell: a new subscription grants nothing, and a known one keeps its stored
 * plan while its status and dates follow the provider (a price taken out of the settings never keeps a plan paid).
 */
async function applyState(
  deps: BillingDeps,
  state: ProviderSubscription,
  from: EventSource | null,
  depth = 0,
  /** Told once this call's own write of `state` has committed, before the settle: never for a state already stored. */
  onWrite?: () => void,
  checkoutBinding?: CheckoutBinding,
): Promise<Written> {
  const { db, provider } = deps;
  const alarm = deps.alarm ?? reportBillingAlarm;
  if (depth > 3) throw new ProviderError('retry', 'subscriptions kept changing while being written');
  let change: RevenueChange | undefined;
  let other: string | undefined;
  let rereadAfterFirstWrite = false;
  const written = await inTransaction(db, async ({ db: tx }): Promise<Written> => {
    change = undefined;
    other = undefined;
    rereadAfterFirstWrite = false;
    const [existing] = await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.provider, provider.provider), eq(subscriptions.providerEnv, provider.env), eq(subscriptions.providerSubscriptionId, state.id)))
      .for('update');
    // First ownership comes from a checkout verified against both the ledger and fresh provider state.
    // An existing subscription retains its account even if the provider's custom data changes.
    if ((existing && state.customerId !== existing.providerCustomerId) || (checkoutBinding && (
      (existing && checkoutBinding.accountId !== existing.accountId) ||
      (checkoutBinding.existingId && checkoutBinding.existingId !== existing?.id)
    ))) {
      alarm('BILLING_SET_ASIDE');
      return { outcome: 'refused', accountId: null };
    }
    if (existing && state.accountId && state.accountId !== existing.accountId) console.log(billingDiagnostic('subscription_account_changed'));
    const accountId = existing?.accountId ?? checkoutBinding?.accountId ??
      (provider.env === 'sandbox' && deps.allowFixtureSandboxAccount ? state.accountId : null);
    const [account] = accountId ? await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for('share') : [];
    if (!accountId || !account) {
      console.log(billingDiagnostic('subscription_unmatched'));
      // Someone may be paying for nothing: a person looks for it in Paddle's dashboard.
      if (state.status !== 'canceled') alarm('BILLING_UNMATCHED');
      return { outcome: 'unmatched', accountId: null };
    }
    const sold = state.priceId ? provider.priceOf(state.priceId) : null;
    const price = sold ?? (existing ? { plan: existing.plan, billingInterval: existing.billingInterval } : null);
    if (!price) {
      console.log(billingDiagnostic('subscription_price_unknown'));
      // Someone may be paying for a price the settings do not name: a person looks (Register 13 Dec 2026, 18).
      if (state.status !== 'canceled') alarm('BILLING_SET_ASIDE');
      return { outcome: 'refused', accountId };
    }
    if (!sold) console.log(billingDiagnostic('subscription_price_removed'));
    // Keep the last non-overdue state across updates. A delayed notice from an earlier
    // failure must not consume the current payment's grace period, even on an equal read.
    const pastDueAfter = existing?.status === 'past_due' ? existing.pastDueAfter : existing?.providerUpdatedAt ?? null;
    const notice = from?.eventType === 'subscription.past_due' ? from.occurredAt : null;
    const currentNotice = notice && pastDueAfter && notice > pastDueAfter ? notice : null;
    const at = (value: Date) => sql`${value.toISOString()}::timestamptz`;
    const priorFailure = existing?.status === 'past_due' ? existing.pastDueSince : null;
    // Without a known boundary (including pre-migration rows), keep the recorded date.
    // A current notice can backdate a later observation but can never extend grace.
    const refined = currentNotice && priorFailure && currentNotice < priorFailure
      ? sql`date_trunc('milliseconds', least(${at(currentNotice)}, now()))` : null;
    if (existing && existing.providerUpdatedAt.getTime() >= state.updatedAt.getTime()) {
      if (refined && state.status === 'past_due' && state.updatedAt.getTime() === existing.providerUpdatedAt.getTime()) {
        await tx.update(subscriptions).set({ pastDueSince: refined }).where(eq(subscriptions.id, existing.id));
      }
      return { outcome: existing.providerUpdatedAt.getTime() > state.updatedAt.getTime() ? 'older' : 'applied', accountId };
    }
    if (state.status !== 'canceled' && existing?.status !== 'canceled') {
      const [live] = await tx
        .select({ id: subscriptions.providerSubscriptionId })
        .from(subscriptions)
        .where(and(eq(subscriptions.accountId, accountId), eq(subscriptions.providerEnv, provider.env), ne(subscriptions.status, 'canceled'), ne(subscriptions.providerSubscriptionId, state.id)))
        .for('update');
      if (live) {
        other = live.id;
        return { outcome: 'refused', accountId };
      }
    }
    // On first binding, even a completion callback can find a long-overdue plan.
    // Use the fresh subscription date when there is no earlier row, on sweeps and
    // for obsolete notices. A later generic update cannot restart the clock.
    const observed = currentNotice ?? (!existing || !from || notice ? state.updatedAt : null);
    const firstSeen = observed ? sql`least(${at(observed)}, now())` : sql`now()`;
    const pastDueSince = state.status === 'past_due'
      ? refined ?? priorFailure ?? sql`date_trunc('milliseconds', ${firstSeen})` : null;
    const founding = (existing?.founding ?? false) || (state.discountId !== null && provider.isFounding(state.discountId));
    const foundingEndsAt = state.discountId !== null && provider.isFounding(state.discountId) ? state.discountEndsAt : (existing?.foundingEndsAt ?? null);
    const values = {
      providerCustomerId: state.customerId,
      plan: price.plan,
      billingInterval: price.billingInterval,
      status: state.status,
      currentPeriodStartsAt: state.currentPeriodStartsAt,
      currentPeriodEndsAt: state.currentPeriodEndsAt,
      // Set once when the row ends and kept while it stays ended (a pause, then a cancel, keeps the pause's time), so
      // Free's month never moves; emptied when it runs again. The row is locked above. A stop before the stored state
      // of a running row is stale (a pause Paddle kept after a resume): the new state's own time stands in.
      stoppedAt: state.stoppedAt ? (existing?.stoppedAt ?? (existing && state.stoppedAt < existing.providerUpdatedAt ? state.updatedAt : state.stoppedAt)) : null,
      endsAt: state.endsAt,
      pastDueSince,
      pastDueAfter: state.status === 'past_due' ? pastDueAfter : null,
      founding,
      foundingEndsAt,
      providerUpdatedAt: state.updatedAt,
      updatedAt: sql`now()`,
    };
    const rows = await tx
      .insert(subscriptions)
      .values({ accountId, provider: provider.provider, providerEnv: provider.env, providerSubscriptionId: state.id, ...values })
      .onConflictDoUpdate({
        target: [subscriptions.provider, subscriptions.providerEnv, subscriptions.providerSubscriptionId],
        set: values,
        // A missing-row read cannot lock a concurrent first insert. Re-read the committed
        // row before updating it so the next change uses the real prior plan and ownership.
        setWhere: existing
          ? and(eq(subscriptions.accountId, accountId), sql`${subscriptions.providerUpdatedAt} < excluded.provider_updated_at`)
          : sql`false`,
      })
      .returning({ id: subscriptions.id });
    // Another job won the first insert or already wrote a state as new or newer.
    if (rows.length === 0) {
      const [owner] = await tx.select({
        accountId: subscriptions.accountId,
        customerId: subscriptions.providerCustomerId,
        providerUpdatedAt: subscriptions.providerUpdatedAt,
      }).from(subscriptions).where(and(
        eq(subscriptions.provider, provider.provider),
        eq(subscriptions.providerEnv, provider.env),
        eq(subscriptions.providerSubscriptionId, state.id),
      ));
      if (owner?.accountId !== accountId || owner.customerId !== state.customerId) {
        alarm('BILLING_SET_ASIDE');
        return { outcome: 'refused', accountId: null };
      }
      rereadAfterFirstWrite = !existing && owner.providerUpdatedAt.getTime() < state.updatedAt.getTime();
      return { outcome: 'older', accountId };
    }
    // Once per state written, so a repeat of the same state is quiet: the person may be paying for another plan.
    if (!sold && state.status !== 'canceled') alarm('BILLING_UNSOLD_PRICE');
    change = {
      accountId,
      before: existing ? { plan: existing.plan, status: existing.status, billingInterval: existing.billingInterval, createdAt: existing.createdAt } : null,
      after: { plan: price.plan, status: state.status, billingInterval: price.billingInterval },
      refunded: false,
      eventId: from?.id ?? state.id,
    };
    return { outcome: 'applied', accountId };
  }).catch((error: unknown) => {
    // Two first states for one account written at once: the queue tries again, and the second is then the newcomer.
    if (codeOf(error) === UNIQUE_VIOLATION) throw new ProviderError('retry', 'two subscriptions for one account at once');
    throw error;
  });
  if (rereadAfterFirstWrite) return applyState(deps, state, from, depth + 1, onWrite, checkoutBinding);
  if (other) {
    // The other one as the provider holds it now: ended there already, it is written first, and this one goes in.
    const otherState = await provider.subscription(other).catch((error: unknown) => {
      if (error instanceof ProviderError && error.kind === 'not_found') return undefined;
      throw error;
    });
    // Only an ended one makes room: a paused one still holds the account's one live place, so the new one is canceled.
    if (!otherState || otherState.status === 'canceled') {
      if (otherState) await applyState(deps, otherState, null, depth + 1);
      else await db.update(subscriptions).set({ status: 'canceled', stoppedAt: sql`coalesce(${subscriptions.stoppedAt}, date_trunc('milliseconds', now()))`, updatedAt: sql`now()` }).where(and(eq(subscriptions.providerEnv, provider.env), eq(subscriptions.providerSubscriptionId, other)));
      return applyState(deps, state, from, depth + 1, onWrite, checkoutBinding);
    }
    // Two checkouts at once may both have paid. Report the duplicate before trying to cancel it, since the
    // cancellation can fail. A person needs to verify cancellation and refund status in Paddle's dashboard.
    console.error(billingDiagnostic('second_subscription_needs_review'));
    alarm('BILLING_SECOND_SUBSCRIPTION');
    const ended = state.status === 'canceled' ? state : await canceled(provider, state.id);
    await applyState(deps, ended, null, depth + 1, undefined, checkoutBinding);
    return { outcome: 'refused', accountId: written.accountId };
  }
  if (written.accountId && (written.outcome === 'applied' || written.outcome === 'older')) {
    // The write has committed: its revenue event goes now, before the settle, so a settle that fails (and is tried
    // again, finding the same state written) does not lose it. A crash in between does.
    const report = change;
    if (report) onWrite?.();
    if (deps.billing.mode === 'live' && report) afterCommit(() => reportRevenue(db, report));
    await settlePlanPosts(deps, written.accountId);
  }
  return written;
}

/** When this worker process last read each stored plan from the provider, and which reads it already reported. */
export interface PlanCheckMemory {
  /** The subscription's row id, and when it was last read (this process's clock, in milliseconds). */
  checked: Map<string, number>;
  /** Rows the provider did not have, refused, or kept failing to show for hours: reported once each per process. */
  unread: Set<string>;
  /**
   * Accounts whose plan was written while their posts could not be settled (a post being changed each time): settled
   * first by the next sweep, since a row written as canceled is no longer among those the sweep reads.
   */
  unsettled: Set<string>;
  /** Rows the provider could not be asked for (busy, down), and since when: reported once it lasts `FAILING_ALARM_MS`. */
  failing: Map<string, number>;
  /** The key was refused at the last read: reported once, and again only after a read worked in between. */
  keyRefused: boolean;
  /** Rows to read again in an hour though not overdue: their refunds were not read, or one is under an hour old. */
  soon?: Set<string>;
  /** Cursor and short-lived polling delays for checkouts still eligible for first activation. */
  checkouts?: { unbound?: { count: number; newest: string }; after?: string; readAfter: Map<string, number> };
  /**
   * The same three for the read of a plan's refunds and chargebacks (`lostRefund`); made on first use. `ending`: plans
   * whose cancel for a refund was sent and not answered, so it may have landed (`saidIfEnded`).
   */
  refunds?: { failing: Map<string, number>; said: Set<string>; keyRefused: boolean; ending?: Set<string> };
}

/**
 * A settle yields to a change holding a post's row (`settlePlanPosts`), which is held for a moment: tried again at
 * once, a few times, before the work is left to a later run. Only a "try again" is tried again.
 */
async function overAMoment<T>(deps: Pick<BillingDeps, 'pause'>, work: () => Promise<T>, tries = 3, pauseMs = 250): Promise<T> {
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ProviderError && error.kind === 'retry') || attempt >= tries) throw error;
      await pause(pauseMs);
    }
  }
}

/** A plan still running is read again once a day; one that is overdue (`reconcilePlans`), once an hour. */
const RECHECK_MS = 24 * 3_600_000;
const RECHECK_OVERDUE_MS = 3_600_000;
/** A newer state at the provider this much older than now was not brought by its own event: reported. */
const MISSED_AFTER_MS = 3_600_000;
/** A plan the provider could not be asked for, sweep after sweep, for this long is reported. */
const FAILING_ALARM_MS = 6 * 3_600_000;
/** No new read starts once a sweep's reads have taken this long: each may wait 15 seconds, and the sweep's job has 240. */
const READS_BUDGET_MS = 150_000;

const CHECKOUT_READS_PER_SWEEP = 4;
const CHECKOUT_CANDIDATES_PER_SWEEP = 24;
type PlanSweepTally = { read: number; applied: number; failed: number; unsettled: number };

/**
 * The current pending row limits which ledger entries are polled. Superseded attempts and accounts with a
 * running subscription are excluded. Older unresolved attempts still get a turn, with a slower retry cadence.
 * Keep completed checkouts until the matching subscription has ended. The query skips active subscribers.
 */
async function reconcilePendingCheckouts(
  deps: BillingDeps, seen: PlanCheckMemory, slots: number, deadline: number, tally: PlanSweepTally,
): Promise<boolean> {
  if (slots < 1 || Date.now() >= deadline || deps.billing.accounts?.length === 0) return false;
  const { db, provider, billing } = deps;
  const alarm = deps.alarm ?? reportBillingAlarm;
  const pending: NonNullable<PlanCheckMemory['checkouts']> = (seen.checkouts ??= { readAfter: new Map() });
  const now = Date.now();
  // An interrupted create can lose the transaction ID before the ledger write. Never
  // expire that hold on a timer. Report the incident even when there's no ledger to read.
  const [unbound] = await db.select({
    count: sql<number>`(count(*) over ())::int`,
    newest: sql<string>`${sandboxCheckouts.createdAt}::text`,
    reference: sandboxCheckouts.reference,
  }).from(sandboxCheckouts).where(and(
    eq(sandboxCheckouts.providerEnv, provider.env),
    billing.accounts ? inArray(sandboxCheckouts.accountId, [...billing.accounts]) : undefined,
    sql`${sandboxCheckouts.providerTransactionId} is null and ${sandboxCheckouts.createdAt} < now() - interval '5 minutes'`,
  )).orderBy(desc(sandboxCheckouts.createdAt), asc(sandboxCheckouts.reference)).limit(1);
  if (!unbound) delete pending.unbound;
  else if (!pending.unbound || unbound.count > pending.unbound.count || unbound.newest > pending.unbound.newest) {
    // Keep one alarm for the group. The newest reservation's reference links it to a support case in local logs.
    const result = deps.alarm
      ? deps.alarm('BILLING_CHECKOUT_UNBOUND')
      : reportBillingAlarm('BILLING_CHECKOUT_UNBOUND', 'worker', unbound.reference ?? undefined);
    if (!dropped(result)) pending.unbound = { count: unbound.count, newest: unbound.newest };
  } else pending.unbound = { count: unbound.count, newest: unbound.newest };
  for (const [id, after] of pending.readAfter) if (after <= now) pending.readAfter.delete(id);
  const rows = await db.select({
    accountId: checkoutTransactions.accountId,
    transactionId: checkoutTransactions.providerTransactionId,
    old: sql<boolean>`${checkoutTransactions.createdAt} < now() - interval '4 days'`,
  }).from(checkoutTransactions).innerJoin(sandboxCheckouts, and(
    eq(sandboxCheckouts.accountId, checkoutTransactions.accountId),
    eq(sandboxCheckouts.providerEnv, checkoutTransactions.providerEnv),
    eq(sandboxCheckouts.providerTransactionId, checkoutTransactions.providerTransactionId),
  )).where(and(
    eq(checkoutTransactions.provider, provider.provider),
    eq(checkoutTransactions.providerEnv, provider.env),
    billing.accounts ? inArray(checkoutTransactions.accountId, [...billing.accounts]) : undefined,
    pending.after ? gt(checkoutTransactions.providerTransactionId, pending.after) : undefined,
    sql`not exists (select 1 from subscriptions s
      where s.account_id = checkout_transactions.account_id and s.provider = checkout_transactions.provider
      and s.provider_env = checkout_transactions.provider_env and s.status <> 'canceled')`,
  )).orderBy(asc(checkoutTransactions.providerTransactionId)).limit(CHECKOUT_CANDIDATES_PER_SWEEP);
  let visited = 0;
  for (const row of rows) {
    if (slots < 1 || Date.now() >= deadline) break;
    visited += 1;
    pending.after = row.transactionId;
    if (pending.readAfter.has(row.transactionId)) continue;
    slots -= 1;
    tally.read += 1;
    pending.readAfter.set(row.transactionId, now + (row.old ? RECHECK_MS : RECHECK_OVERDUE_MS));
    if (pending.readAfter.size > 1024) {
      const oldest = pending.readAfter.keys().next();
      if (!oldest.done) pending.readAfter.delete(oldest.value);
    }
    let verified: Awaited<ReturnType<typeof checkoutSubscription>>;
    try {
      verified = await checkoutSubscription(deps, row.transactionId, null);
      seen.keyRefused = false;
    } catch (error) {
      tally.failed += 1;
      if (!(error instanceof ProviderError)) {
        reportError(error, { where: 'worker', route: 'billing' });
        continue;
      }
      if (error.status === 401 || error.status === 403) {
        if (!seen.keyRefused) seen.keyRefused = !dropped(alarm('BILLING_KEY_REFUSED'));
        return true;
      }
      if (error.kind !== 'retry') {
        if (dropped(alarm('BILLING_SET_ASIDE'))) pending.readAfter.delete(row.transactionId);
      } else if (row.old) {
        if (dropped(alarm('BILLING_CHECKOUT_NOT_READ'))) pending.readAfter.delete(row.transactionId);
      }
      if (error.kind === 'retry' && (error.status === undefined || error.status === 429)) return true;
      continue;
    }
    if (!verified || verified === 'pending') continue;
    try {
      if (verified !== 'canceled') {
        const applied = await overAMoment(deps, () => applyState(deps, verified.state, null, 0, () => {
          tally.applied += 1;
          logCheckoutApplied(verified.reference, 'reconciliation');
          if (deps.alarm) deps.alarm('BILLING_EVENT_MISSED');
          else reportBillingAlarm('BILLING_EVENT_MISSED', 'worker', verified.reference ?? undefined);
        }, verified.binding));
        if (applied.outcome !== 'applied' && applied.outcome !== 'older') continue;
      }
      const retired = await db.delete(sandboxCheckouts).where(and(
        eq(sandboxCheckouts.accountId, row.accountId),
        eq(sandboxCheckouts.providerEnv, provider.env),
        eq(sandboxCheckouts.providerTransactionId, row.transactionId),
        // A stale payment read can return an older or equal subscription revision. Successful
        // processing alone cannot authorize another checkout. Require the same evidence as rejoining.
        verified === 'canceled' ? undefined : exists(endedCheckout(db, row.accountId, provider.env, {
          subscriptionId: verified.state.id, customerId: verified.state.customerId,
        })),
      )).returning({ accountId: sandboxCheckouts.accountId });
      if (retired.length > 0) pending.readAfter.delete(row.transactionId);
    } catch (error) {
      tally.unsettled += 1;
      seen.unsettled.add(row.accountId);
      if (!(error instanceof ProviderError && error.kind === 'retry')) reportError(error, { where: 'worker', route: 'billing' });
    }
  }
  if (visited === rows.length && rows.length < CHECKOUT_CANDIDATES_PER_SWEEP) delete pending.after;
  return false;
}

/**
 * The worker's sweep reads stored plans from the provider again, so a webhook that never arrived (the provider gave
 * up, the job's tries ran out, the event was set aside) cannot leave a plan wrong for good: a canceled plan paid for
 * ever, or a payer on Free after a resume or a payment that went through (exactly-once audit, 13 Dec 2026, finding 2).
 *
 * Every row of this world that is not canceled (a canceled one never runs again at the provider) is read once a day.
 * An overdue one is read once an hour, and first: `active` or `past_due` with its period over a day past (a renewal
 * or an end that never came), or with its scheduled cancel's date an hour past (its own event has had its time). At
 * most `limit` reads a sweep, so a restart (the memory is this process's) or many plans never flood the provider, and
 * the reads end at the first one the provider does not answer or limits, and no read starts once the sweep's reads
 * have taken 150 seconds, so a provider that hangs or answers slowly cannot hold the sweep past its time. The state read goes through the job's own write (`applyState`): only a newer one is written,
 * and the account's posts are settled.
 *
 * A small share of reads also checks outstanding server-recorded checkouts whose first event may have been lost.
 * Refunds and chargebacks whose events were lost are found in the step after each plan read (`lostRefund`).
 */
export async function reconcilePlans(deps: BillingDeps, seen: PlanCheckMemory, { limit = 20, budgetMs = READS_BUDGET_MS }: { limit?: number; budgetMs?: number } = {}): Promise<{ read: number; applied: number; failed: number; unsettled: number }> {
  const { db, provider } = deps;
  const alarm = deps.alarm ?? reportBillingAlarm;
  // Never null (an empty date compares to null, and nulls would sort first).
  const overdue = sql<boolean>`(${subscriptions.status} in ('active', 'past_due') and (coalesce(${subscriptions.currentPeriodEndsAt} < now() - interval '1 day', false) or coalesce(${subscriptions.endsAt} < now() - interval '1 hour', false)))`;
  const rows = await db
    .select({
      id: subscriptions.id,
      accountId: subscriptions.accountId,
      providerSubscriptionId: subscriptions.providerSubscriptionId,
      providerCustomerId: subscriptions.providerCustomerId,
      overdue,
      // A scheduled cancel's date an hour past: its event has had its time, however new the provider's state is.
      endDue: sql<boolean>`coalesce(${subscriptions.endsAt} < now() - interval '1 hour', false)`,
    })
    .from(subscriptions)
    .where(and(eq(subscriptions.provider, provider.provider), eq(subscriptions.providerEnv, provider.env), ne(subscriptions.status, 'canceled')))
    .orderBy(sql`${overdue} desc`, asc(subscriptions.providerUpdatedAt), asc(subscriptions.id));
  // Rows that ended or went are forgotten, so the memory holds only plans still running.
  const running = new Set(rows.map((row) => row.id));
  for (const id of seen.checked.keys()) if (!running.has(id)) seen.checked.delete(id);
  for (const id of seen.unread) if (!running.has(id)) seen.unread.delete(id);
  for (const id of seen.failing.keys()) if (!running.has(id)) seen.failing.delete(id);
  for (const id of seen.refunds?.failing.keys() ?? []) if (!running.has(id)) seen.refunds!.failing.delete(id);
  for (const id of seen.refunds?.said ?? []) if (!running.has(id)) seen.refunds!.said.delete(id);
  for (const id of seen.soon ?? []) if (!running.has(id)) seen.soon!.delete(id);
  // A cancel for a lost refund that an earlier sweep sent and never heard back from, whose plan is stored as ended
  // by now (the provider's own cancel event wrote it, so the sweep no longer reads it): the refund is said here.
  const ending = [...(seen.refunds?.ending ?? [])].filter((id) => !running.has(id));
  if (ending.length > 0) {
    const ended = await db
      .select({ id: subscriptions.id, accountId: subscriptions.accountId, providerSubscriptionId: subscriptions.providerSubscriptionId, plan: subscriptions.plan, billingInterval: subscriptions.billingInterval, status: subscriptions.status })
      .from(subscriptions)
      .where(inArray(subscriptions.id, ending));
    for (const id of ending) {
      const row = ended.find((one) => one.id === id);
      seen.refunds!.ending!.delete(id);
      if (row?.status === 'canceled') saidRefund(deps, row);
    }
  }
  const tally = { read: 0, applied: 0, failed: 0, unsettled: 0 };
  // Accounts an earlier sweep wrote but could not settle: first, whatever their row says now.
  for (const accountId of [...seen.unsettled]) {
    await settlePlanPosts(deps, accountId).then(
      () => seen.unsettled.delete(accountId),
      (error: unknown) => {
        tally.unsettled += 1;
        if (!(error instanceof ProviderError && error.kind === 'retry')) reportError(error, { where: 'worker', route: 'billing' });
      },
    );
  }
  const at = Date.now();
  const due = rows.filter((row) => at - (seen.checked.get(row.id) ?? -Infinity) >= (row.overdue || seen.soon?.has(row.id) ? RECHECK_OVERDUE_MS : RECHECK_MS)).slice(0, limit);
  // Leave a small share for new checkouts even while stored plans have a backlog.
  const checkoutSlots = Math.min(CHECKOUT_READS_PER_SWEEP, Math.max(limit > 1 ? 1 : 0, limit - due.length));
  if (await reconcilePendingCheckouts(deps, seen, checkoutSlots, at + Math.min(budgetMs, 35_000), tally)) return tally;
  let refundsOff = false;
  for (const row of due.slice(0, limit - tally.read)) {
    // Always one read a sweep, so the first plan in line is never starved.
    if (tally.read > 0 && Date.now() - at > budgetMs) break;
    tally.read += 1;
    // `asked`: past the read, into Builtiz's own write and settle (a failure there is not Paddle's).
    let asked = false;
    try {
      const state = await provider.subscription(row.providerSubscriptionId);
      // Recovery notices and state updates must refer to this row's subscription and customer.
      if (state.id !== row.providerSubscriptionId || state.customerId !== row.providerCustomerId) {
        throw new ProviderError('refused', 'the subscription read does not match its local binding');
      }
      asked = true;
      seen.keyRefused = false;
      seen.failing.delete(row.id);
      seen.unread.delete(row.id);
      const [clock] = await db.execute<{ now: Date }>(sql`select now() as now`).then((result) => result.rows);
      const now = new Date(clock!.now).getTime();
      // Written if newer; the same state settles the account's posts again, which changes nothing once settled.
      // The count and the alarm come from the write itself (a conditional one), never from a read before it: a
      // state an event's job wrote meanwhile is neither. Said once the write commits and before its settle, so a
      // settle that fails does not lose it; a second try finds the state stored and says nothing again.
      // Before the write, as `lostRefund` says its own: once written as canceled the row is not read again.
      if (state.status === 'canceled') saidIfEnded(deps, seen, row, state);
      await overAMoment(deps, () =>
        applyState(deps, state, null, 0, () => {
          tally.applied += 1;
          console.error(billingDiagnostic('plan_recovered'));
          // A state minutes old may have its own event still on its way: only an old one says a webhook was lost.
          // A scheduled cancel is read an hour after its date, when the provider's state is about an hour old
          // too: the date is what says it.
          if (row.endDue || now - state.updatedAt.getTime() > MISSED_AFTER_MS) alarm('BILLING_EVENT_MISSED');
        }),
      );
      // Then the plan's refunds and chargebacks, a step of its own: its failure never undoes or holds back the
      // repair above, of this plan or of the plans behind it. `stop` (the provider unreachable or limiting): no more
      // refunds are asked for in this sweep, and the plans' own states still are. `soon`, and a plan whose refunds
      // were not asked for: read again in an hour, overdue or not (`seen.soon`). `unwritten`: ended at the provider
      // and not yet here, so read again the next sweep.
      const refunds = state.status === 'canceled' ? 'done' : refundsOff ? 'soon' : await lostRefund(deps, seen, row, now, at + budgetMs, tally);
      if (refunds === 'stop') refundsOff = true;
      if (refunds === 'unwritten') continue;
      seen.checked.set(row.id, at);
      if (refunds === 'done') seen.soon?.delete(row.id);
      else (seen.soon ??= new Set()).add(row.id);
    } catch (error) {
      if (asked) {
        // Past the read, the state may be written and its settle not done (a post being changed each time, or a
        // failure of the settle's own): the row is read again the next sweep, and the account is settled then even
        // if its row reads canceled by then and is no longer listed.
        tally.unsettled += 1;
        seen.unsettled.add(row.accountId);
        if (!(error instanceof ProviderError && error.kind === 'retry')) reportError(error, { where: 'worker', route: 'billing' });
        continue;
      }
      tally.failed += 1;
      if (!(error instanceof ProviderError)) {
        // One plan's failure never stops the others: reported, and read again the next sweep.
        reportError(error, { where: 'worker', route: 'billing' });
        continue;
      }
      if (error.status === 401 || error.status === 403) {
        // The key refused: every other read would be refused too. Reported once, until a read works again; the
        // next sweep asks again.
        if (!seen.keyRefused) seen.keyRefused = !dropped(alarm('BILLING_KEY_REFUSED'));
        break;
      }
      if (error.kind === 'retry') {
        // Busy or down: read again the next sweep, and reported once it has lasted hours for this plan.
        const since = seen.failing.get(row.id) ?? at;
        seen.failing.set(row.id, since);
        if (at - since >= FAILING_ALARM_MS && !seen.unread.has(row.id) && !dropped(alarm('BILLING_PLAN_NOT_READ'))) seen.unread.add(row.id);
        // Not reachable at all (each such read waits 15 seconds), or limiting: no more reads in this sweep.
        if (error.status === undefined || error.status === 429) break;
        continue;
      }
      // The provider does not have it, or refused: the plan is kept as stored, asked again in an hour or a day, and
      // reported once per plan (a key of another Paddle account answers this for every plan).
      console.error(billingDiagnostic('plan_read_failed'));
      // An alarm the limit kept back is not remembered: the plan is asked for, and said, again the next sweep.
      if (!seen.unread.has(row.id) && dropped(alarm('BILLING_PLAN_NOT_READ'))) continue;
      seen.checked.set(row.id, at);
      seen.unread.add(row.id);
    }
  }
  return tally;
}

/**
 * A plan read as ended whose cancel for a lost refund was sent by an earlier sweep and never answered: that cancel
 * landed (or another did meanwhile; the refund was still not applied here), so the refund is said now, and counted
 * on live, whether this sweep reads the ended state itself or finds the row already written as ended by the
 * provider's own cancel event. Kept in the worker's memory: a restart in between leaves it an ordinary cancel, with
 * nothing said.
 */
function saidIfEnded(deps: BillingDeps, seen: PlanCheckMemory, row: { id: string; accountId: string }, state: ProviderSubscription): void {
  if (!seen.refunds?.ending?.delete(row.id)) return;
  const price = state.priceId ? deps.provider.priceOf(state.priceId) : null;
  saidRefund(deps, { accountId: row.accountId, providerSubscriptionId: state.id, plan: price?.plan ?? null, billingInterval: price?.billingInterval ?? null });
}

function saidRefund(deps: BillingDeps, row: { accountId: string; providerSubscriptionId: string; plan: 'builder' | 'pro' | null; billingInterval: 'month' | 'year' | null }): void {
  console.error(billingDiagnostic('refund_found'));
  (deps.alarm ?? reportBillingAlarm)('BILLING_REFUND_MISSED');
  const { plan, billingInterval } = row;
  // The same id as the event's job gives it, so a late event counts nothing twice.
  if (deps.billing.mode === 'live' && plan && billingInterval) afterCommit(() => reportRevenue(deps.db, { accountId: row.accountId, before: null, after: { plan, status: 'canceled', billingInterval }, refunded: true, eventId: `refund:${row.providerSubscriptionId}` }));
}

/**
 * A refund or a chargeback whose event never arrived (`reconcilePlans`): after either, the provider still shows the
 * plan running, since only Builtiz's own cancel ends it, so the subscription's state cannot say it. The plan's
 * approved refunds and chargebacks are read and judged by the event job's own rule (`endedBy`); the first that ends
 * the plan ends it at the provider, and is said then (`BILLING_REFUND_MISSED`, and on live the refund counted), before
 * Builtiz's own write: the provider's cancel event may write it first, and a write that fails is repaired by the
 * next sweep as an ordinary cancel, which would say nothing of a refund.
 *
 * An adjustment approved less than an hour ago is checked again later to give its webhook time to arrive.
 * A refund missing its transaction ID cannot end the plan. The sweep checks the remaining adjustments before
 * reporting the missing ID so a verified refund or chargeback can still end the plan.
 *
 * Its failures are its own and are said as `BILLING_REFUNDS_NOT_READ`: a refused key (the key needs the permission
 * to read adjustments) once until a read works; a payment or a cancel the provider refuses for good, once a plan;
 * busy or down, after 6 hours. `soon`: read again in an hour. `stop`: the same, and no more refunds are asked for
 * in this sweep. `unwritten`: ended at the provider, the write or its settle still owed; read again the next sweep.
 */
async function lostRefund(
  deps: BillingDeps,
  seen: PlanCheckMemory,
  row: { id: string; accountId: string; providerSubscriptionId: string },
  now: number,
  until: number,
  tally: { applied: number; failed: number; unsettled: number },
): Promise<'done' | 'soon' | 'stop' | 'unwritten'> {
  const { provider } = deps;
  const alarm = deps.alarm ?? reportBillingAlarm;
  const memory: NonNullable<PlanCheckMemory['refunds']> = (seen.refunds ??= { failing: new Map(), said: new Set(), keyRefused: false });
  let ended: ProviderSubscription | null = null;
  let young = false;
  try {
    // Each payment is read once, however many of its refunds are listed.
    const payments = new Map<string, Promise<ProviderTransaction>>();
    const once: BillingDeps = { ...deps, provider: {
      ...provider,
      transaction: (id) => payments.get(id) ?? payments.set(id, provider.transaction(id)).get(id)!,
      // Remembered before it is sent: a cancel whose answer is lost may have landed, and the next read would then
      // show an ended plan with nothing to say a refund ended it (`saidIfEnded`).
      cancelNow: (id) => {
        (memory.ending ??= new Set()).add(row.id);
        return provider.cancelNow(id);
      },
    } };
    let missingPayment = false;
    for (const one of await provider.adjustments(row.providerSubscriptionId)) {
      if (now - one.at.getTime() <= MISSED_AFTER_MS) {
        young = true;
        continue;
      }
      if (one.action === 'refund' && !one.transactionId) {
        missingPayment = true;
        continue;
      }
      // The sweep's time for reads is spent (a plan with many refunded payments, each answered slowly): next sweep.
      if (Date.now() > until) return 'soon';
      ended = await endedBy(once, { kind: 'adjustment', action: one.action, status: one.status, type: one.type, transactionId: one.transactionId }, row.providerSubscriptionId);
      if (ended) break;
    }
    if (missingPayment && !ended) throw new ProviderError('refused', MISSING_REFUND_PAYMENT);
    memory.keyRefused = false;
    memory.failing.delete(row.id);
    memory.said.delete(row.id);
  } catch (error) {
    tally.failed += 1;
    if (!(error instanceof ProviderError)) {
      reportError(error, { where: 'worker', route: 'billing' });
      return 'soon';
    }
    if (error.status === 401 || error.status === 403) {
      if (!memory.keyRefused) memory.keyRefused = !dropped(alarm('BILLING_REFUNDS_NOT_READ'));
      return 'done';
    }
    if (error.kind === 'retry') {
      const since = memory.failing.get(row.id) ?? Date.now();
      memory.failing.set(row.id, since);
      if (Date.now() - since >= FAILING_ALARM_MS && !memory.said.has(row.id) && !dropped(alarm('BILLING_REFUNDS_NOT_READ'))) memory.said.add(row.id);
      return error.status === undefined || error.status === 429 ? 'stop' : 'soon';
    }
    console.error(billingDiagnostic('refund_read_failed'));
    if (!memory.said.has(row.id) && dropped(alarm('BILLING_REFUNDS_NOT_READ'))) return 'soon';
    memory.said.add(row.id);
    // An unreadable older payment must not delay the recheck already owed to a recent adjustment.
    return young && error.message === MISSING_REFUND_PAYMENT ? 'soon' : 'done';
  }
  if (!ended) {
    memory.ending?.delete(row.id);
    return young ? 'soon' : 'done';
  }
  memory.ending?.delete(row.id);
  const last = ended;
  console.error(billingDiagnostic('refund_found'));
  alarm('BILLING_REFUND_MISSED');
  const price = last.priceId ? provider.priceOf(last.priceId) : null;
  // The same id as the event's job gives it, so a late event counts nothing twice.
  if (deps.billing.mode === 'live' && price) afterCommit(() => reportRevenue(deps.db, { accountId: row.accountId, before: null, after: { plan: price.plan, status: 'canceled', billingInterval: price.billingInterval }, refunded: true, eventId: `refund:${last.id}` }));
  try {
    await overAMoment(deps, () => applyState(deps, last, null, 0, () => void (tally.applied += 1)));
  } catch (error) {
    // Ended at the provider and said; the write or its settle is finished by the next sweep's read of the canceled state.
    tally.unsettled += 1;
    seen.unsettled.add(row.accountId);
    if (!(error instanceof ProviderError && error.kind === 'retry')) reportError(error, { where: 'worker', route: 'billing' });
    return 'unwritten';
  }
  return 'done';
}

/** What `fillPlanMonths` found and did, in counts. */
export interface PlanMonthsFill {
  /** Stored subscriptions of this provider's world, each read from the provider. */
  read: number;
  /** The same state as stored, with the period start or the stop time to fill (with `confirm`: filled). */
  filled: number;
  /** A newer state at the provider: written as the job writes one, which settles its posts (only with `confirm`). */
  applied: number;
  /** Nothing to fill, or a newer state written meanwhile (a webhook) left the fill nothing to write. */
  unchanged: number;
  /** The provider could not be asked, or does not have it: left as it was. */
  failed: number;
  /** Accounts whose posts were settled after their columns were filled. */
  settled: number;
}

/**
 * Once, after migration 0027: each stored subscription read from the provider, for the two columns the migration
 * could not know (`current_period_starts_at`, and the real `stopped_at`). The same state as stored (the job's "same
 * or older" check would skip it) writes only those two columns, and the account's posts are settled by the new
 * months; a newer state goes through the job's own write. Without `confirm` it reads and counts, and writes nothing.
 * Run by `node apps/api/dist/plan-months-command.js` on the API's host (src/plan-months-command.ts).
 */
export async function fillPlanMonths(deps: BillingDeps, { confirm }: { confirm: boolean }): Promise<PlanMonthsFill> {
  const { db, provider } = deps;
  const tally: PlanMonthsFill = { read: 0, filled: 0, applied: 0, unchanged: 0, failed: 0, settled: 0 };
  const rows = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.provider, provider.provider), eq(subscriptions.providerEnv, provider.env)))
    .orderBy(asc(subscriptions.createdAt));
  const toSettle = new Set<string>();
  for (const row of rows) {
    tally.read += 1;
    const state = await provider.subscription(row.providerSubscriptionId).catch((error: unknown) => {
      if (error instanceof ProviderError) return undefined;
      throw error;
    });
    if (!state) {
      tally.failed += 1;
      continue;
    }
    const stored = row.providerUpdatedAt.getTime();
    const given = state.updatedAt.getTime();
    if (given > stored) {
      tally.applied += 1;
      if (confirm) await overAMoment(deps, () => applyState(deps, state, null));
      continue;
    }
    const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
    // A stop the job kept stays (a pause, then a cancel, keeps the pause's time): only an empty one, or the stand-in
    // migration 0027 wrote (the stored state's time), takes the provider's.
    const stoppedAt = row.stoppedAt === null || same(row.stoppedAt, row.providerUpdatedAt) ? state.stoppedAt : row.stoppedAt;
    if (given < stored || (same(row.currentPeriodStartsAt, state.currentPeriodStartsAt) && same(row.stoppedAt, stoppedAt))) {
      tally.unchanged += 1;
      continue;
    }
    if (!confirm) {
      tally.filled += 1;
      continue;
    }
    // Only while the stored state is still the one read: a webhook written meanwhile wins, and the row counts as
    // unchanged (its own write settled its posts). On an ended row that webhook keeps the migration's stand-in stop,
    // which a later run no longer recognises: accepted, as the fill runs once, straight after the deploy.
    const written = await db
      .update(subscriptions)
      .set({ currentPeriodStartsAt: state.currentPeriodStartsAt, stoppedAt, updatedAt: sql`now()` })
      .where(and(eq(subscriptions.id, row.id), eq(subscriptions.providerUpdatedAt, row.providerUpdatedAt)))
      .returning({ id: subscriptions.id });
    if (written.length === 0) {
      tally.unchanged += 1;
      continue;
    }
    tally.filled += 1;
    toSettle.add(row.accountId);
  }
  for (const accountId of toSettle) {
    // Tried again at once when a post is being changed: a second run would find the columns filled and skip the settle.
    await overAMoment(deps, () => settlePlanPosts(deps, accountId));
    tally.settled += 1;
  }
  return tally;
}

/**
 * The account's X posts follow the plan in force now (8 Dec 2026, question 3): held for a plan and still ahead,
 * they go back to waiting when the plan covers them; waiting past what the plan covers in their plan month (`planMonth`), they are
 * held ahead of their time, so the person sees it days before and the plan coming back sends them. Posts that went or
 * are going count first; the rest in the order of their time. Idempotent.
 *
 * The other networks the same way, past the plan's posts a month (Free's 15, counted as Schedule counts them, every
 * network but X together), whatever ended the plan: a cancel, a pause, a full refund or a chargeback (decided 11 Dec
 * 2026, so one paid month cannot send a year of posts). A failed payment past its 7 days holds only X: the plan still
 * runs until Paddle cancels it. Every settle releases such holds the plan now covers, so a plan taken again sends them.
 *
 * The plan is read under the plan's lock, so two jobs one after the other settle by the newest plan. It never waits
 * for a post's row (see below), so it cannot be one of two changes that wait on each other.
 */
export async function settlePlanPosts(deps: Pick<BillingDeps, 'db' | 'queue' | 'billing'>, accountId: string): Promise<{ released: number; held: number }> {
  const { released, held } = await settleChanges(deps, accountId);
  return { released, held };
}

/** `settlePlanPosts`, also answering the ids of the posts it changed: put on hold for the plan, or no longer held for it. */
async function settleChanges(deps: Pick<BillingDeps, 'db' | 'queue' | 'billing'>, accountId: string): Promise<{ released: number; held: number; changed: string[] }> {
  return settleIn(deps, accountId).catch((error: unknown) => {
    // A row or the plan's lock held past the lock's timeout: tried again, as when a row is held.
    if (codeOf(error) === '55P03') throw new ProviderError('retry', "an account's post was being changed while its plan was settled");
    throw error;
  });
}

function settleIn(deps: Pick<BillingDeps, 'db' | 'queue' | 'billing'>, accountId: string): Promise<{ released: number; held: number; changed: string[] }> {
  return inTransaction(deps.db, async ({ db: tx, executor }) => {
    if (!(await mayPublish(tx, accountId))) return { released: 0, held: 0, changed: [] };
    await lockPlan(tx, accountId);
    // The plan's lock first, then the posts' rows without waiting: a claim or an edit holds a post's row and then asks
    // for the plan's lock, and Schedule again or a reconnect hold the plan's lock and then write a post's row. The
    // settle is the side that yields: a row someone holds ends this try at once, and the job or the sweep tries again.
    await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.accountId, accountId), inArray(posts.status, ['scheduled', 'on_hold']), sql`${posts.publishAt} > now()`))
      .orderBy(asc(posts.id))
      .for('update', { noWait: true });
    const plan = await deps.billing.planOf(tx, accountId);
    if (!plan) return { released: 0, held: 0, changed: [] };
    const onX = await planOfPosts(tx, plan, accountId);
    const offX = await planOfOtherPosts(tx, plan, accountId);
    const release = [...onX.release, ...offX.release];
    const hold = [...onX.hold, ...offX.hold];
    const changed: string[] = [];
    const released = await releasePlanHoldsIn(tx, executor as SqlExecutor, deps.queue, accountId, { only: release, noWait: true, changed });
    const held = await holdAhead(tx, hold);
    return { released, held: held.length, changed: [...changed, ...held] };
  });
}

/**
 * Accounts whose settle after a change yielded each time and has a later try waiting, so no second one is started.
 * The value says a further change came meanwhile: the try in flight may have read before it, so one more follows.
 */
const settlingLater = new Map<string, { again: boolean }>();

/**
 * One rule after every change a person or an assistant makes to a post (decided 13 Dec 2026): the plan covers a
 * month's earliest posts. The account's posts are settled at once (`settlePlanPosts`), so a place freed by Move to
 * drafts or a new time sends the next held post back to waiting, and a post put back by Undo, or moved behind the
 * others, in a full month leaves the last in line waiting for the plan, which may be that post. Schedule still
 * refuses a new post past the plan; Undo and Change time never do (their check skips the plan's counts), since this
 * decides.
 *
 * Called after the change has committed, never inside its transaction (the settle takes the plan's lock first, the
 * change a post's row first). It never fails the request. A post's row busy each time (the settle yields, never
 * waits) leaves the settle to a few later tries in this process (a line in the log says when they ran out); past those, or if the process stops first, a post
 * left waiting past the plan is held by its claim (`planHold`), and a hold with a place free is released by the
 * worker's sweep (`accountsWithPlanHoldAhead`). An account billing does not count costs nothing.
 *
 * Answers the ids of the posts this settle changed, for the change's own answer (`alsoChanged`); none when it
 * yielded to a later try, whose changes show when the lists are next read.
 */
/**
 * The worker's sweep of plan settles: accounts past a failed payment's 7 days with X posts still waiting, and a batch
 * of the accounts with a post held for the plan ahead of its time (a place freed with no settle right after it: a post
 * that failed, a settle that kept yielding). The sweep it answers keeps where its last batch ended and goes on from
 * there (from the start again once the round is done), so every account is reached, never the same first batch.
 * One account's failure never stops the others: a post being changed meanwhile waits for the next sweep, anything
 * else goes to `report`.
 */
export function planSettleSweep(deps: Pick<BillingDeps, 'db' | 'queue' | 'billing'>, report: (error: unknown) => void, limit?: number): () => Promise<void> {
  let after: string | undefined;
  return async () => {
    const holds = await accountsWithPlanHoldAhead(deps.db, deps.billing, { after, ...(limit !== undefined ? { limit } : {}) });
    after = holds.after;
    const toSettle = new Set([...(await graceEndedWithPostsWaiting(deps.db, deps.billing)), ...holds.accounts]);
    for (const accountId of toSettle) {
      await settlePlanPosts(deps, accountId).catch((error: unknown) => {
        if (!(error instanceof ProviderError && error.kind === 'retry')) report(error);
      });
    }
  };
}

export async function settleAfterChange(
  deps: { db: Database; queue: Pick<Queue, 'schedulePublish'>; billing: Billing | undefined },
  accountId: string,
  later: { tries: number; everyMs: number } = { tries: 5, everyMs: 2_000 },
): Promise<string[]> {
  return (await settleAfterChangeKnown(deps, accountId, later)).changed;
}

/**
 * `settleAfterChange`, for a caller that must not say more than it knows: `settled` is false when the settle did not
 * run to its end in the request (it yielded to another change and a later try has it, or it failed), so the posts as
 * read may still be put on hold.
 */
export async function settleAfterChangeKnown(
  deps: { db: Database; queue: Pick<Queue, 'schedulePublish'>; billing: Billing | undefined },
  accountId: string,
  later: { tries: number; everyMs: number } = { tries: 5, everyMs: 2_000 },
): Promise<{ changed: string[]; settled: boolean }> {
  const { billing } = deps;
  if (!billing || (billing.accounts && !billing.accounts.includes(accountId))) return { changed: [], settled: true };
  const settle = () => settleChanges({ db: deps.db, queue: deps.queue, billing }, accountId);
  const yielded = (error: unknown) => error instanceof ProviderError && error.kind === 'retry';
  try {
    return { changed: (await overAMoment({}, settle)).changed, settled: true };
  } catch (error) {
    if (!yielded(error)) {
      reportError(error, { where: 'api', route: 'billing' });
      return { changed: [], settled: false };
    }
    const waiting = settlingLater.get(accountId);
    // A later try is on its way: it must run after this change too.
    if (waiting) {
      waiting.again = true;
      return { changed: [], settled: false };
    }
    const mine = { again: false };
    settlingLater.set(accountId, mine);
    let left = later.tries;
    const again = () => {
      const timer = setTimeout(() => {
        mine.again = false;
        settle().then(
          () => {
            // A change that came while this try ran may not be in what it read: once more.
            if (mine.again) return again();
            settlingLater.delete(accountId);
          },
          (failure: unknown) => {
            if (yielded(failure) && (left -= 1) > 0) return again();
            settlingLater.delete(accountId);
            if (yielded(failure)) console.log(`[billing] the settle after a change kept yielding for one account: left to the claim and the sweep`);
            else reportError(failure, { where: 'api', route: 'billing' });
          },
        );
      }, later.everyMs);
      // Never a reason for the process to stay up.
      timer.unref();
    };
    again();
    return { changed: [], settled: false };
  }
}

async function holdAhead(tx: TxDatabase, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const held = await tx
    .update(posts)
    .set({ status: 'on_hold', problem: 'needs_plan' })
    .where(and(inArray(posts.id, ids), eq(posts.status, 'scheduled'), sql`${posts.publishAt} > now()`))
    .returning({ id: posts.id });
  return held.map((row) => row.id);
}

/**
 * Which of the account's waiting X posts the plan covers in their plan month: posts that went or are going take their
 * place first, then the waiting ones (and those held ahead for a plan) in the order of their time. Answers the held
 * ones it now covers (`release`) and the waiting ones it does not (`hold`): each post is placed once, so a second
 * settle changes nothing.
 */
async function planOfPosts(tx: TxDatabase, plan: PlanInForce, accountId: string): Promise<{ release: string[]; hold: string[] }> {
  // The database's clock, the one `holdAhead` and the claim read.
  const [clock] = await tx.execute<{ now: Date }>(sql`select now() as now`).then((result) => result.rows);
  const now = new Date(clock!.now);
  // From the start of the plan's month running now (`planMonth`): earlier months are settled.
  const monthStart = planMonth(plan, now).start;
  const rows = await tx
    .select({ id: posts.id, text: posts.text, publishAt: posts.publishAt, status: posts.status, problem: posts.problem, imageCount: postImageCount })
    .from(posts)
    .where(and(eq(posts.accountId, accountId), eq(posts.network, 'x'), gte(posts.publishAt, monthStart), or(inArray(posts.status, ['posted', 'publishing', 'unconfirmed', 'scheduled', 'on_hold']), mayStillPost)))
    .orderBy(asc(posts.publishAt), asc(posts.id));
  // A failed post is read only while it may still turn out posted (`mayStillPost`): it keeps its place, as the claim
  // counts it (`planHold`), so no post is sent back to waiting only to be held at its time.
  const went = (status: string) => status === 'posted' || status === 'publishing' || status === 'unconfirmed' || status === 'failed';
  const ahead = (row: (typeof rows)[number]) => row.publishAt.getTime() > now.getTime();
  // A hold for a plan whose time passed waits for the person: it takes no place.
  const placed = rows.filter((row) => !(row.status === 'on_hold' && row.problem === 'needs_plan' && !ahead(row)));
  const ordered = [...placed.filter((row) => went(row.status)), ...placed.filter((row) => !went(row.status))];
  const used = new Map<string, { all: number; links: number }>();
  const release: string[] = [];
  const hold: string[] = [];
  for (const row of ordered) {
    const month = planMonth(plan, row.publishAt).start.toISOString();
    const count = used.get(month) ?? { all: 0, links: 0 };
    used.set(month, count);
    // A post with images counts among the posts with links, as at Schedule and at the claim (`xCountsAsLinkPost`).
    const linked = xCountsAsLinkPost(row.text, row.imageCount);
    const fits = count.all < plan.limits.xPostsPerMonth && (!linked || count.links < plan.limits.xLinkPostsPerMonth);
    const heldForPlan = row.status === 'on_hold' && row.problem === 'needs_plan';
    if (fits || went(row.status)) {
      count.all += 1;
      if (linked) count.links += 1;
      if (heldForPlan) release.push(row.id);
      continue;
    }
    // Waiting for a reconnect: left as it is (its claim asks the plan again). Only a post still ahead is held.
    if (row.status === 'scheduled' && ahead(row)) hold.push(row.id);
  }
  return { release, hold };
}

/**
 * The same placing for the posts on every other network together (Free's posts a month, as `offXCount` counts them
 * before Schedule): posts that went or are going first, then the rest in the order of their time. A plan with no such
 * limit covers them all. Answers the holds it now covers (`release`) and the waiting posts past it (`hold`).
 */
async function planOfOtherPosts(tx: TxDatabase, plan: PlanInForce, accountId: string): Promise<{ release: string[]; hold: string[] }> {
  const [clock] = await tx.execute<{ now: Date }>(sql`select now() as now`).then((result) => result.rows);
  const now = new Date(clock!.now);
  // From the start of the plan's month running now (`planMonth`); after a paid plan ended that is no earlier than its
  // end, so posts sent under the plan take none of Free's month (decided 11 Dec 2026).
  const monthStart = planMonth(plan, now).start;
  const rows = await tx
    .select({ id: posts.id, publishAt: posts.publishAt, status: posts.status, problem: posts.problem })
    .from(posts)
    .where(
      and(
        eq(posts.accountId, accountId),
        ne(posts.network, 'x'),
        ne(posts.network, 'fake'),
        isNotNull(posts.socialAccountId),
        gte(posts.publishAt, monthStart),
        or(inArray(posts.status, ['posted', 'publishing', 'unconfirmed', 'scheduled', 'on_hold']), mayStillPost),
      ),
    )
    .orderBy(asc(posts.publishAt), asc(posts.id));
  // A failed post is read only while it may still turn out posted (`mayStillPost`): it keeps its place, as the claim
  // counts it (`planHold`), so no post is sent back to waiting only to be held at its time.
  const went = (status: string) => status === 'posted' || status === 'publishing' || status === 'unconfirmed' || status === 'failed';
  const ahead = (row: (typeof rows)[number]) => row.publishAt.getTime() > now.getTime();
  const heldForPlan = (row: (typeof rows)[number]) => row.status === 'on_hold' && row.problem === 'needs_plan';
  const of = plan.limits.postsPerMonth;
  if (of === null) return { release: rows.filter((row) => heldForPlan(row) && ahead(row)).map((row) => row.id), hold: [] };
  // A hold whose time passed waits for the person: it takes no place.
  const placed = rows.filter((row) => !(heldForPlan(row) && !ahead(row)));
  const ordered = [...placed.filter((row) => went(row.status)), ...placed.filter((row) => !went(row.status))];
  const used = new Map<string, number>();
  const release: string[] = [];
  const hold: string[] = [];
  for (const row of ordered) {
    const month = planMonth(plan, row.publishAt).start.toISOString();
    const count = used.get(month) ?? 0;
    if (count < of || went(row.status)) {
      used.set(month, count + 1);
      if (heldForPlan(row)) release.push(row.id);
      continue;
    }
    if (row.status === 'scheduled' && ahead(row)) hold.push(row.id);
  }
  return { release, hold };
}

type EventSourceProvider = Pick<BillingProvider, 'provider' | 'env'>;

function matchingProvider(provider: EventSourceProvider) {
  return and(eq(billingEvents.provider, provider.provider), eq(billingEvents.providerEnv, provider.env));
}

/**
 * Events still `received` a day after they came, and no older than 4 days: their job ran out of its tries (about a
 * day, the provider down for long) or was lost. The worker's sweep queues them again about once an hour (in the first
 * 5 minutes past each full hour they waited), and logs how many; a repeat is harmless, since a job does nothing for an
 * event already done.
 */
export async function stuckBillingEvents(db: Database, provider: EventSourceProvider): Promise<string[]> {
  const rows = await db
    .select({ id: billingEvents.id })
    .from(billingEvents)
    .where(
      and(
        matchingProvider(provider),
        eq(billingEvents.outcome, 'received'),
        sql`${billingEvents.receivedAt} < now() - interval '1 day'`,
        sql`${billingEvents.receivedAt} > now() - interval '4 days'`,
        sql`extract(epoch from now() - ${billingEvents.receivedAt})::bigint % 3600 < 300`,
      ),
    )
    .limit(500);
  return rows.map((row) => row.id);
}

/** What this process already reported, so each stuck or abandoned event is reported once (a restart reports again). */
export interface BillingSweepMemory {
  foreignBacklog?: boolean;
  stuck: Set<string>;
  abandoned: Set<string>;
}

/**
 * The worker's sweep for billing events: queues again those whose job ran out of tries (`stuckBillingEvents`), only
 * when no job of theirs is waiting, retrying or running, and reports what needs a person. By age, not by the hourly
 * window, so a worker that was down still reports: an event still `received` 2 hours after it came (`BILLING_EVENT_STUCK`:
 * its job is tried for a day, but a new payer has no plan meanwhile)
 * and one 4 days after (`BILLING_EVENT_ABANDONED`: no longer queued again), each once per process, in one report per
 * sweep.
 */
export async function sweepBillingEvents(
  db: Database,
  queue: Pick<Queue, 'billingEventQueued' | 'scheduleBillingEvent'>,
  alarm: Alarm,
  seen: BillingSweepMemory,
  provider: EventSourceProvider,
): Promise<{ requeued: number; stuck: number; abandoned: number }> {
  const again: string[] = [];
  for (const id of await stuckBillingEvents(db, provider)) if (!(await queue.billingEventQueued(id))) again.push(id);
  for (const id of again) await queue.scheduleBillingEvent(id);
  // Keep a separate alarm for a stranded environment, without letting its rows fill
  // the matching worker's alert batch. Re-arm after it clears or a report is dropped.
  const overdue = and(eq(billingEvents.outcome, 'received'), sql`${billingEvents.receivedAt} < now() - interval '2 hours'`);
  const [foreign] = await db.select({ id: billingEvents.id }).from(billingEvents)
    .where(and(overdue, or(ne(billingEvents.provider, provider.provider), ne(billingEvents.providerEnv, provider.env))))
    .limit(1);
  seen.foreignBacklog = !!foreign && (seen.foreignBacklog || !dropped(alarm('BILLING_EVENT_ENVIRONMENT')));
  const rows = await db
    .select({ id: billingEvents.id, abandoned: sql<boolean>`${billingEvents.receivedAt} <= now() - interval '4 days'` })
    .from(billingEvents)
    .where(and(overdue, matchingProvider(provider)))
    .orderBy(asc(billingEvents.receivedAt))
    .limit(1000);
  const stuck = rows.filter((row) => !row.abandoned).map((row) => row.id);
  const abandoned = rows.filter((row) => row.abandoned).map((row) => row.id);
  const newStuck = stuck.filter((id) => !seen.stuck.has(id)).length;
  const newAbandoned = abandoned.filter((id) => !seen.abandoned.has(id)).length;
  // Only the events still stuck are remembered: one applied meanwhile is forgotten.
  // An alarm the limit kept back is not remembered: its events are new again the next sweep.
  const [wasStuck, wasAbandoned] = [seen.stuck, seen.abandoned];
  seen.stuck = new Set(newStuck > 0 && dropped(alarm('BILLING_EVENT_STUCK')) ? stuck.filter((id) => wasStuck.has(id)) : stuck);
  seen.abandoned = new Set(newAbandoned > 0 && dropped(alarm('BILLING_EVENT_ABANDONED')) ? abandoned.filter((id) => wasAbandoned.has(id)) : abandoned);
  return { requeued: again.length, stuck: newStuck, abandoned: newAbandoned };
}
