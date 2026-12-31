import { mayPublish } from '../deletion-hold.js';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { CheckoutPlanStatus, PlanName, PlanUsage, StartCheckoutRequest, StartCheckoutResponse } from '@builtiz/contracts';
import { accounts, checkoutTransactions, inTransaction, sandboxCheckouts, subscriptions, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { attachCheckoutReference } from '../error-filter.js';
import { callLimitsOf } from '../call-limit.js';
import { currentAccount } from '../account.js';
import type { Networks } from '../networks/social-accounts.js';
import { DB, NETWORKS, SANDBOX_CHECKOUT } from '../tokens.js';
import { TRANSACTION_ID } from './paddle.js';
import { CHECKOUT_READY, currentPlanUsage, endedCheckout, lockPlan, PAST_DUE_GRACE_DAYS, type Billing } from './plans.js';
import { CheckoutPriceError, CheckoutTermsError, ProviderError, type CompletedCheckout, type ProviderEnv, type SandboxCheckoutProvider } from './provider.js';

const notAvailable = () => new NotFoundException('Checkout is unavailable for this account.');
const existingCheckout = () => new ConflictException('There is an open checkout for a different plan or billing interval. Reopen that checkout or confirm that you want to replace it.');
const staleCheckout = () => new ConflictException('This checkout has changed. Refresh your plan before trying again.');
const waitingForPayment = () => new ConflictException('Builtiz is checking this checkout with Paddle. No new checkout was opened.');
const uncertain = () => new ServiceUnavailableException({
  code: 'checkout_unconfirmed',
  message: 'Checkout is on hold while we confirm its status. You don’t need to pay again.',
});
const alreadySubscribed = () => new ConflictException('This account already has a subscription. No new checkout was opened.');

function eligible(billing: Billing | undefined, accountId: string, mode: string | undefined): billing is Billing & { mode: 'sandbox' | 'live' } {
  // The proxy stamps the environment from server configuration. Older sandbox clients omitted it.
  if (mode !== billing?.mode && !(billing?.mode === 'sandbox' && mode === undefined)) return false;
  return billing?.mode === 'live' ? CHECKOUT_READY : billing?.mode === 'sandbox' && billing.accounts?.includes(accountId) === true;
}

function pendingFor(accountId: string, env: ProviderEnv) {
  return and(eq(sandboxCheckouts.accountId, accountId), eq(sandboxCheckouts.providerEnv, env));
}

function selection(body: unknown): StartCheckoutRequest {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : undefined;
  if ((fields?.plan !== 'builder' && fields?.plan !== 'pro') || (fields.billingInterval !== 'month' && fields.billingInterval !== 'year')) {
    throw new BadRequestException('Choose Builder or Pro and monthly or yearly billing. No checkout was opened.');
  }
  const replaceTransactionId = fields.replaceTransactionId;
  if (replaceTransactionId !== undefined && (typeof replaceTransactionId !== 'string' || !TRANSACTION_ID.test(replaceTransactionId))) {
    throw new BadRequestException('Choose an existing checkout to replace. No checkout was changed.');
  }
  if (fields.restart !== undefined && (fields.restart !== true || !replaceTransactionId)) {
    throw new BadRequestException('Confirm which checkout to restart. No checkout was changed.');
  }
  return { ...(fields.restart === true ? { restart: true as const } : {}), plan: fields.plan, billingInterval: fields.billingInterval, ...(replaceTransactionId === undefined ? {} : { replaceTransactionId }) };
}

async function currentSubscription(db: Database | TxDatabase, accountId: string, env: ProviderEnv) {
  const graceEnd = sql`${subscriptions.pastDueSince} + make_interval(days => ${PAST_DUE_GRACE_DAYS})`;
  const [subscription] = await db.select({
    graceEnd: sql<number | null>`extract(epoch from (${graceEnd})) * 1000`.mapWith(Number),
    graceExpired: sql<boolean | null>`(${graceEnd}) <= now()`,
    plan: subscriptions.plan,
    status: subscriptions.status,
    billingInterval: subscriptions.billingInterval,
    periodEndsAt: subscriptions.currentPeriodEndsAt,
    cancelAt: subscriptions.endsAt,
  }).from(subscriptions).where(and(
    eq(subscriptions.accountId, accountId),
    eq(subscriptions.providerEnv, env),
    ne(subscriptions.status, 'canceled'),
  )).limit(1);
  return subscription && subscription.status !== 'canceled' ? { ...subscription, status: subscription.status } : undefined;
}

function subscribedPlan(plan: PlanName, subscription: NonNullable<Awaited<ReturnType<typeof currentSubscription>>>): CheckoutPlanStatus {
  return {
    plan: subscription.status === 'paused' ? plan : subscription.plan,
    checkoutAvailable: false,
    ...(subscription.status === 'active' ? { activeInterval: subscription.billingInterval } : {}),
    subscription: {
      status: subscription.status,
      ...(subscription.status === 'past_due' && subscription.graceEnd !== null && subscription.graceExpired !== null
        ? { xGrace: { endsAt: new Date(subscription.graceEnd).toISOString(), expired: subscription.graceExpired } } : {}),
      billingInterval: subscription.billingInterval,
      periodEndsAt: subscription.periodEndsAt?.toISOString() ?? null,
      cancelAt: subscription.cancelAt?.toISOString() ?? null,
    },
  };
}

async function completedCheckoutEnded(db: TxDatabase, accountId: string, env: ProviderEnv, completed: CompletedCheckout): Promise<boolean> {
  return (await endedCheckout(db, accountId, env, completed)).length > 0;
}

@Controller('plan')
export class PlanController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(SANDBOX_CHECKOUT) private readonly checkout: SandboxCheckoutProvider | null,
  ) {}

  @Get()
  async status(@Req() request: object, @Headers('x-builtiz-billing-mode') mode: string | undefined): Promise<CheckoutPlanStatus> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    const unavailable = { plan: null, checkoutAvailable: false } as const;
    if (billing?.mode === 'free') {
      const plan = await billing.planOf(this.db, accountId);
      return { plan: plan?.name ?? null, checkoutAvailable: false };
    }
    if (!eligible(billing, accountId, mode)) return unavailable;
    const env = billing.mode;
    const plan = await billing.planOf(this.db, accountId);
    if (!plan) return unavailable;
    // A sandbox allowlist can assign a plan without a payment. Only a stored subscription confirms it.
    const subscription = await currentSubscription(this.db, accountId, env);
    if (subscription) return subscribedPlan(plan.name, subscription);
    const checkout = this.checkout;
    if (checkout?.env !== env || plan.name !== 'free') return { plan: plan.name, checkoutAvailable: false };
    const [owner] = await this.db.select({ deleting: accounts.deletionRequestedAt }).from(accounts).where(eq(accounts.id, accountId));
    if (owner?.deleting !== null) return { plan: plan.name, checkoutAvailable: false };
    const checkoutAvailable = !billing.checkoutPaused;
    const [pending] = await this.db.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
    if (!pending) return { plan: plan.name, checkoutAvailable };
    const selected = { plan: pending.plan, billingInterval: pending.billingInterval };
    const transactionId = pending.providerTransactionId;
    // Two tabs can each load the plan and run four automatic checks. Limit only the provider read.
    // Local activation, cancellation and every checkout mutation must still use fresh state.
    if (transactionId) {
      // A replacement receives a new server-generated reference. Older reservations share a legacy bucket.
      const key = `checkout-status:${env}:${accountId}:${pending.reference ?? 'legacy'}`;
      const budget = await callLimitsOf(this.db).take(key, 12, 60);
      if (!budget.allowed) {
        throw new HttpException({ message: 'Please wait a minute before checking your plan again.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    const state = transactionId
      ? await checkout.sandboxCheckoutStatus(transactionId, accountId, pending.plan, pending.billingInterval).catch(() => 'uncertain' as const)
      : 'uncertain';
    // A start or webhook may have changed local state while Paddle was answering. Reads never retire checkouts.
    return inTransaction(this.db, async ({ db: tx }): Promise<CheckoutPlanStatus> => {
      const available = await mayPublish(tx, accountId);
      await lockPlan(tx, accountId);
      const current = await currentSubscription(tx, accountId, env);
      if (current) return subscribedPlan(plan.name, current);
      if (!available) return { plan: plan.name, checkoutAvailable: false };
      const [latest] = await tx.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
      if (!latest) return { plan: plan.name, checkoutAvailable };
      const support = latest.reference ? { reference: latest.reference } : {};
      if (latest.reference !== pending.reference || latest.providerTransactionId !== transactionId || latest.plan !== selected.plan || latest.billingInterval !== selected.billingInterval) {
        return {
          plan: plan.name,
          checkoutAvailable: false,
          checkout: { ...support, plan: latest.plan, billingInterval: latest.billingInterval, state: 'uncertain' },
        };
      }
      const completed = typeof state === 'object';
      if (state === 'canceled' || (completed && await completedCheckoutEnded(tx, accountId, env, state))) {
        return { plan: plan.name, checkoutAvailable };
      }
      if ((state === 'open' || state === 'restart') && transactionId) {
        return { plan: plan.name, checkoutAvailable, checkout: { ...selected, state, transactionId } };
      }
      return { plan: plan.name, checkoutAvailable: false, checkout: { ...selected, ...support, state: state === 'processing' || completed ? 'processing' : 'uncertain' } };
    });
  }

  @Get('usage')
  async usage(@Req() request: object, @Headers('x-builtiz-billing-mode') mode: string | undefined): Promise<{ usage: PlanUsage | null }> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    if (!billing || (billing.mode !== 'free' && !eligible(billing, accountId, mode))) return { usage: null };
    return { usage: await currentPlanUsage(this.db, billing, accountId) };
  }

  @Post('checkout')
  @HttpCode(200)
  async start(@Req() request: object, @Headers('x-builtiz-billing-mode') mode: string | undefined, @Body() body: unknown): Promise<StartCheckoutResponse> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    const checkout = this.checkout;
    if (!eligible(billing, accountId, mode) || checkout?.env !== billing.mode) throw notAvailable();
    // Even a resume request may create a replacement if the previous checkout has ended.
    if (billing.checkoutPaused) {
      throw new ServiceUnavailableException({
        code: 'checkout_not_opened',
        message: 'Checkout is temporarily unavailable. No new checkout was opened. Check your plan or contact support.',
      });
    }
    const env = billing.mode;
    const { replaceTransactionId, restart, ...input } = selection(body);
    const reference = randomUUID();

    // Commit the reservation first. Local failures or ambiguous remote replies cannot trigger a duplicate create.
    const mayStart = async (tx: TxDatabase) => {
      if (!(await mayPublish(tx, accountId))) throw new ConflictException('Checkout is unavailable while Builtiz deletes your account. Contact support if you need help with this request.');
      await lockPlan(tx, accountId);
      if (await currentSubscription(tx, accountId, env)) throw alreadySubscribed();
      if ((await billing.planOf(tx, accountId))?.name !== 'free') throw notAvailable();
    };
    const pending = await inTransaction(this.db, async ({ db: tx }) => {
      await mayStart(tx);
      const [pending] = await tx.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
      if (replaceTransactionId && pending?.providerTransactionId !== replaceTransactionId) throw staleCheckout();
      if (pending) {
        if (replaceTransactionId && !restart && pending.plan === input.plan && pending.billingInterval === input.billingInterval) {
          throw new ConflictException('This checkout already matches your plan and billing interval. Reopen it to continue.');
        }
        return pending;
      }
      await tx.insert(sandboxCheckouts).values({ reference, accountId, providerEnv: env, ...input });
      return undefined;
    });

    if (pending) {
      if (pending.reference) attachCheckoutReference(request, pending.reference);
      if (!pending.providerTransactionId) throw uncertain();
      const transactionId = pending.providerTransactionId;
      // Keep the checkout available if the replacement price is stale or unreachable.
      // The provider checks the old checkout just before cancellation, and checks the new price again before creation.
      if (replaceTransactionId) {
        await checkout.verifySandboxCheckoutPrice(input.plan, input.billingInterval).catch(() => {
          throw new ConflictException('Builtiz could not confirm the new price. Your existing checkout is unchanged.');
        });
      }
      const status = await (replaceTransactionId
        ? checkout.cancelSandboxCheckout(transactionId, accountId, pending.plan, pending.billingInterval, restart ? 'restart' : 'open')
        : checkout.sandboxCheckoutStatus(transactionId, accountId, pending.plan, pending.billingInterval)).catch((error: unknown) => {
        if (error instanceof CheckoutTermsError) {
          throw new ConflictException('This checkout changed. Refresh your plan or contact Builtiz support before starting another checkout.');
        }
        throw uncertain();
      });
      if (status === 'restart') throw staleCheckout();
      if (status === 'open') {
        if (pending.plan !== input.plan || pending.billingInterval !== input.billingInterval) throw existingCheckout();
        await inTransaction(this.db, ({ db: tx }) => mayStart(tx));
        return { transactionId };
      }
      if (status === 'processing') throw waitingForPayment();
      if (status !== 'canceled' && typeof status !== 'object') throw uncertain();
      // Swap the exact resolved checkout into a fresh reservation. Two tabs can only reserve once.
      await inTransaction(this.db, async ({ db: tx }) => {
        await mayStart(tx);
        if (typeof status === 'object' && !await completedCheckoutEnded(tx, accountId, env, status)) throw waitingForPayment();
        const replaced = await tx.update(sandboxCheckouts).set({
          ...input, reference, providerTransactionId: null, createdAt: new Date(),
        }).where(and(pendingFor(accountId, env), eq(sandboxCheckouts.providerTransactionId, transactionId)))
          .returning({ accountId: sandboxCheckouts.accountId });
        if (replaced.length === 0) throw staleCheckout();
      });
    }

    // A delayed provider response may only bind or release this exact reservation.
    attachCheckoutReference(request, reference);
    const reserved = and(pendingFor(accountId, env), eq(sandboxCheckouts.reference, reference),
      sql`${sandboxCheckouts.providerTransactionId} is null`);
    let transactionId: string;
    try {
      transactionId = await checkout.startSandboxCheckout(accountId, input.plan, input.billingInterval);
    } catch (error) {
      // Validation, authentication, permission and rate-limit rejections never created a transaction.
      // A timeout, conflict, unreadable success or server error still requires reconciliation.
      const rejected = error instanceof ProviderError && error.status !== undefined &&
        [400, 401, 403, 422, 429].includes(error.status);
      if (!(error instanceof CheckoutPriceError) && !rejected) throw uncertain();
      await this.db.delete(sandboxCheckouts).where(reserved);
      throw new ServiceUnavailableException({
        code: 'checkout_not_opened',
        message: error instanceof CheckoutPriceError
          ? 'Builtiz could not confirm the price. No checkout was opened.'
          : 'No checkout was opened. Try again later or contact support.',
      });
    }
    const canOpen = await inTransaction(this.db, async ({ db: tx }) => {
      // Save an in-flight response for reconciliation even if deletion began during the provider call.
      const available = await mayPublish(tx, accountId);
      await lockPlan(tx, accountId);
      const saved = await tx.update(sandboxCheckouts).set({ providerTransactionId: transactionId })
        .where(reserved)
        .returning({ accountId: sandboxCheckouts.accountId });
      if (saved.length === 0) throw notAvailable();
      await tx.insert(checkoutTransactions).values({
        reference, accountId, provider: 'paddle', providerEnv: env, providerTransactionId: transactionId, ...input,
      });
      return available;
    });
    if (!canOpen) throw notAvailable();
    return { transactionId };
  }
}
