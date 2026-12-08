import { sendEvent } from '@builtiz/analytics';
import type { Database } from '@builtiz/db';
import type { BillingInterval, PaidPlan, SubscriptionStatus } from './provider.js';

/** A subscription's state before and after the billing job wrote it, for the revenue events. */
export interface RevenueChange {
  accountId: string;
  before: { plan: PaidPlan; status: SubscriptionStatus; billingInterval: BillingInterval; createdAt: Date } | null;
  after: { plan: PaidPlan; status: SubscriptionStatus; billingInterval: BillingInterval };
  /** Ended by a full refund or a chargeback. */
  refunded: boolean;
  /** The `billing_events` row: each event is sent once, seeded by it. */
  eventId: string;
}

const DAY_MS = 86_400_000;

/**
 * The revenue events (`docs/architecture.md`, Revenue), sent after the job's write has committed and only with
 * BILLING=live, so the sandbox never counts as revenue. Seeded by the provider event's row (a refund by its
 * subscription, so its two approved events count once): a repeat sends nothing.
 * No amounts: revenue is read in the provider's own dashboard, never summed from events.
 */
export function reportRevenue(db: Database, change: RevenueChange): void {
  const { accountId, before, after } = change;
  const at = new Date();
  const seed = (name: string) => ({ seed: `${change.eventId}:${name}`, at });
  const live = (status: SubscriptionStatus | undefined) => status === 'active' || status === 'past_due';
  if (!live(before?.status) && live(after.status) && before?.status !== 'paused') {
    sendEvent(db, accountId, 'subscription_started', { plan: after.plan, billing_interval: after.billingInterval }, seed('started'));
  } else if (before && live(before.status) && live(after.status) && (before.plan !== after.plan || before.billingInterval !== after.billingInterval)) {
    sendEvent(db, accountId, 'subscription_changed', { from_plan: before.plan, plan: after.plan, billing_interval: after.billingInterval }, seed('changed'));
  } else if (before && before.status !== 'canceled' && after.status === 'canceled') {
    sendEvent(db, accountId, 'subscription_canceled', { plan: after.plan, tenure_days: Math.max(0, Math.floor((at.getTime() - before.createdAt.getTime()) / DAY_MS)) }, seed('canceled'));
  }
  if (change.refunded) sendEvent(db, accountId, 'payment_refunded', { plan: after.plan }, seed('refunded'));
}
