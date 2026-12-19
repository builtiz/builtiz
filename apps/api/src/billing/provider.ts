import type { PlanName } from '@builtiz/contracts';
import type { BILLING_INTERVALS, PROVIDER_ENVS, PROVIDERS, SUBSCRIPTION_STATUSES } from '@builtiz/db';

/**
 * The payment provider behind one small interface (`docs/research/2026-12-08-billing/handover.md`, section 3), so
 * the rest of Builtiz never reads a provider's words and Dodo Payments can take Paddle's place. Pull request 2 holds
 * what the webhook needs; checkout, change, cancel at the period's end, keep and the portal come with pull request 4.
 */

// The names are the database's (`packages/db`, `subscriptions`): one name for one idea.
export type Provider = (typeof PROVIDERS)[number];
/** Which of the provider's two worlds a row or an event came from. */
export type ProviderEnv = (typeof PROVIDER_ENVS)[number];
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export type PaidPlan = Exclude<PlanName, 'free'>;

/** A subscription as the provider holds it now, in Builtiz's words. */
export interface ProviderSubscription {
  id: string;
  customerId: string;
  /** The Builtiz account the server-made checkout named in its custom data. Null when it names none. */
  accountId: string | null;
  status: SubscriptionStatus;
  /** The recurring price, one of the four Builtiz sells. Null: none of them (`priceOf` says which). */
  priceId: string | null;
  /** When the period paid for now started. Null while paused or canceled. */
  currentPeriodStartsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  /**
   * When the plan stopped being paid for, while it is ended (paused or canceled): the provider's cancel time, else its
   * pause time, else the time of this state. Null while it runs.
   */
  stoppedAt: Date | null;
  /** A cancel scheduled for this time. Null if none. */
  endsAt: Date | null;
  /** The discount on it now, if any, and when it ends (null: no end, or none). */
  discountId: string | null;
  discountEndsAt: Date | null;
  /** When the provider last changed it: a newer state replaces an older one, never the reverse. */
  updatedAt: Date;
}

/** A payment (a transaction) as the provider holds it now, for deciding what a refund ends. */
export interface ProviderTransaction {
  id: string;
  subscriptionId: string | null;
  /** The period the payment paid for. Null: not a subscription's period (a one-off charge). */
  periodEndsAt: Date | null;
  /** What was paid, in the currency's smallest unit. */
  paid: bigint;
  /** What approved refunds gave back so far, in the same unit. */
  refunded: bigint;
}

/** An adjustment (a refund, a chargeback, a credit) on a subscription's payment, in Builtiz's words. */
export interface AdjustmentFacts {
  subscriptionId: string | null;
  action: 'refund' | 'credit' | 'chargeback' | 'chargeback_reverse' | 'chargeback_warning' | 'chargeback_warning_reverse' | 'credit_reverse' | 'other';
  status: 'pending_approval' | 'approved' | 'rejected' | 'reversed' | 'other';
  /** `full` or `partial`; null when the provider names none. */
  type: 'full' | 'partial' | null;
  /** The payment it adjusts, shape-checked; null when the provider names none. */
  transactionId: string | null;
}

/** An adjustment as the provider lists it now, with when it last changed there (its approval, for an approved one). */
export interface ProviderAdjustment extends AdjustmentFacts {
  at: Date;
}

/** What an event asks of Builtiz, read from a signed webhook. */
export type ProviderEvent = { kind: 'subscription'; subscriptionId: string; transactionId?: string } | { kind: 'checkout'; transactionId: string } | ({ kind: 'adjustment' } & AdjustmentFacts) | { kind: 'ignored' };

/** The envelope of a webhook: its id (each is applied once), type and time. */
export interface WebhookEnvelope {
  eventId: string;
  eventType: string;
  occurredAt: Date;
  event: ProviderEvent;
  /**
   * Sent by the provider's simulator (sandbox only): its data is a sample, or whatever the person typed there. The job
   * reads the provider for it, as for any event, and never changes a subscription because of it.
   */
  simulated: boolean;
}

/** Why a signed body is not an event Builtiz can read: said in the log, never with the body. */
export type EnvelopeProblem = 'not JSON' | 'bad id' | 'no type' | 'no date';

export type ReadEnvelope = { ok: true; envelope: WebhookEnvelope } | { ok: false; why: EnvelopeProblem };

/** Why the provider could not be asked, or refused. `not_found` and `refused` are final; `retry` is tried again. */
export class ProviderError extends Error {
  constructor(
    readonly kind: 'not_found' | 'refused' | 'retry',
    /** For the log: a status and the provider's code, never a person's data. */
    detail: string,
    /** The provider's HTTP status, when it answered: a 401 or 403 means its key needs a person. */
    readonly status?: number,
  ) {
    super(detail);
    this.name = 'ProviderError';
  }
}

/** No transaction call was made: the sandbox catalog could not be confirmed. */
export class CheckoutPriceError extends Error {}

/** A previously opened sandbox transaction no longer matches the checkout Builtiz can safely present. */
export class CheckoutTermsError extends Error {}

export interface CompletedCheckout {
  subscriptionId: string;
  customerId: string;
}

export type SandboxCheckoutStatus = 'open' | 'restart' | 'canceled' | 'processing' | ({ state: 'completed' } & CompletedCheckout);

export interface SandboxCheckoutProvider {
  readonly env: ProviderEnv;
  verifySandboxCheckoutPrice(plan: PaidPlan, billingInterval: BillingInterval): Promise<string>;
  startSandboxCheckout(accountId: string, plan: PaidPlan, billingInterval: BillingInterval): Promise<string>;
  cancelSandboxCheckout(transactionId: string, accountId: string, plan: PaidPlan, billingInterval: BillingInterval, expected?: 'open' | 'restart'): Promise<'canceled' | 'processing'>;
  sandboxCheckoutStatus(transactionId: string, accountId: string, plan: PaidPlan, billingInterval: BillingInterval): Promise<SandboxCheckoutStatus>;
}

export interface BillingProvider {
  readonly provider: Provider;
  readonly env: ProviderEnv;
  /** Reads a webhook's envelope from its raw body, already signed (`verifyPaddleSignature`), or says why it cannot. */
  readEnvelope(rawBody: Buffer): ReadEnvelope;
  /** The subscription's current state. Throws `ProviderError`. */
  subscription(id: string): Promise<ProviderSubscription>;
  /** Ends the subscription now, with nothing more charged. An already canceled one is done. Throws `ProviderError`. */
  cancelNow(id: string): Promise<ProviderSubscription>;
  /** A payment with its approved refunds. Throws `ProviderError`. */
  transaction(id: string): Promise<ProviderTransaction>;
  /** Fresh provider proof of the paid recurring checkout for this exact transaction, or null while Paddle settles. */
  completedCheckout(id: string): Promise<(CompletedCheckout & { priceId: string }) | 'canceled' | null>;
  /**
   * The subscription's approved refunds and chargebacks, the newest first, at most 50 (one answer of the provider's).
   * Every one names this subscription: an answer wider than what was asked is narrowed here. Throws `ProviderError`.
   */
  adjustments(subscriptionId: string): Promise<ProviderAdjustment[]>;
  /** The plan and interval a price stands for, or null for a price Builtiz does not sell. */
  priceOf(priceId: string): { plan: PaidPlan; billingInterval: BillingInterval } | null;
  /** Whether a discount is one of the two founding-member discounts. */
  isFounding(discountId: string): boolean;
}
