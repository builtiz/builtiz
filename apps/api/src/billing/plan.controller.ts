import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Inject, NotFoundException, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { CheckoutPlanStatus, PlanName, StartCheckoutRequest, StartCheckoutResponse } from '@builtiz/contracts';
import { checkoutTransactions, inTransaction, sandboxCheckouts, subscriptions, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { currentAccount } from '../account.js';
import type { Networks } from '../networks/social-accounts.js';
import { DB, NETWORKS, SANDBOX_CHECKOUT } from '../tokens.js';
import { TRANSACTION_ID } from './paddle.js';
import { CHECKOUT_READY, lockPlan, type Billing } from './plans.js';
import { CheckoutPriceError, CheckoutTermsError, ProviderError, type CompletedCheckout, type ProviderEnv, type SandboxCheckoutProvider } from './provider.js';

const notAvailable = () => new NotFoundException('Checkout is unavailable for this account.');
const existingCheckout = () => new ConflictException('There is an open checkout for a different plan or billing interval. Reopen that checkout or confirm that you want to replace it.');
const staleCheckout = () => new ConflictException('This checkout has changed. Refresh your plan before trying again.');
const waitingForPayment = () => new ConflictException('Builtiz is checking this checkout with Paddle. No new checkout was opened. Refresh your plan after the payment is confirmed.');
const uncertain = () => new ServiceUnavailableException({
  code: 'checkout_unconfirmed',
  message: 'Builtiz could not confirm whether Paddle opened a checkout. Check the transaction in Paddle before trying again.',
});
const alreadySubscribed = () => new ConflictException('This account already has a subscription. No new checkout was opened.');

function eligible(billing: Billing | undefined, accountId: string, mode: string | undefined): billing is Billing {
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
  return { plan: fields.plan, billingInterval: fields.billingInterval, ...(replaceTransactionId === undefined ? {} : { replaceTransactionId }) };
}

async function currentSubscription(db: Database | TxDatabase, accountId: string, env: ProviderEnv) {
  const [subscription] = await db.select({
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
      billingInterval: subscription.billingInterval,
      periodEndsAt: subscription.periodEndsAt?.toISOString() ?? null,
      cancelAt: subscription.cancelAt?.toISOString() ?? null,
    },
  };
}

async function completedCheckoutEnded(db: TxDatabase, accountId: string, env: ProviderEnv, completed: CompletedCheckout): Promise<boolean> {
  const [ended] = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(
    eq(subscriptions.accountId, accountId),
    eq(subscriptions.provider, 'paddle'),
    eq(subscriptions.providerEnv, env),
    eq(subscriptions.providerSubscriptionId, completed.subscriptionId),
    eq(subscriptions.providerCustomerId, completed.customerId),
    eq(subscriptions.status, 'canceled'),
    sql`${subscriptions.stoppedAt} <= now()`,
  )).limit(1);
  return ended !== undefined;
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
    if (!eligible(billing, accountId, mode)) return unavailable;
    const env = billing.mode;
    const plan = await billing.planOf(this.db, accountId);
    if (!plan) return unavailable;
    // A sandbox allowlist can assign a plan without a payment. Only a stored subscription confirms it.
    const subscription = await currentSubscription(this.db, accountId, env);
    if (subscription) return subscribedPlan(plan.name, subscription);
    const checkout = this.checkout;
    if (checkout?.env !== env || plan.name !== 'free') return { plan: plan.name, checkoutAvailable: false };
    const [pending] = await this.db.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
    if (!pending) return { plan: plan.name, checkoutAvailable: true };
    const selected = { plan: pending.plan, billingInterval: pending.billingInterval };
    const transactionId = pending.providerTransactionId;
    const state = transactionId
      ? await checkout.sandboxCheckoutStatus(transactionId, accountId, pending.plan, pending.billingInterval).catch(() => 'uncertain' as const)
      : 'uncertain';
    // A start or webhook may have changed local state while Paddle was answering. Reads never retire checkouts.
    return inTransaction(this.db, async ({ db: tx }): Promise<CheckoutPlanStatus> => {
      await lockPlan(tx, accountId);
      const current = await currentSubscription(tx, accountId, env);
      if (current) return subscribedPlan(plan.name, current);
      const [latest] = await tx.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
      if (!latest) return { plan: plan.name, checkoutAvailable: true };
      if (latest.providerTransactionId !== transactionId || latest.plan !== selected.plan || latest.billingInterval !== selected.billingInterval) {
        return {
          plan: plan.name,
          checkoutAvailable: false,
          checkout: { plan: latest.plan, billingInterval: latest.billingInterval, state: 'uncertain' },
        };
      }
      const completed = typeof state === 'object';
      if (state === 'canceled' || (completed && await completedCheckoutEnded(tx, accountId, env, state))) {
        return { plan: plan.name, checkoutAvailable: true };
      }
      if (state === 'open' && transactionId) {
        return { plan: plan.name, checkoutAvailable: true, checkout: { ...selected, state, transactionId } };
      }
      return { plan: plan.name, checkoutAvailable: false, checkout: { ...selected, state: state === 'processing' || completed ? 'processing' : 'uncertain' } };
    });
  }

  @Post('checkout')
  @HttpCode(200)
  async start(@Req() request: object, @Headers('x-builtiz-billing-mode') mode: string | undefined, @Body() body: unknown): Promise<StartCheckoutResponse> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    const checkout = this.checkout;
    if (!eligible(billing, accountId, mode) || checkout?.env !== billing.mode) throw notAvailable();
    const env = billing.mode;
    const { replaceTransactionId, ...input } = selection(body);

    // Commit the reservation first. Local failures or ambiguous remote replies cannot trigger a duplicate create.
    const mayStart = async (tx: TxDatabase) => {
      await lockPlan(tx, accountId);
      if (await currentSubscription(tx, accountId, env)) throw alreadySubscribed();
      if ((await billing.planOf(tx, accountId))?.name !== 'free') throw notAvailable();
    };
    const pending = await inTransaction(this.db, async ({ db: tx }) => {
      await mayStart(tx);
      const [pending] = await tx.select().from(sandboxCheckouts).where(pendingFor(accountId, env));
      if (replaceTransactionId && pending?.providerTransactionId !== replaceTransactionId) throw staleCheckout();
      if (pending) {
        if (replaceTransactionId && pending.plan === input.plan && pending.billingInterval === input.billingInterval) {
          throw new ConflictException('This checkout already matches your plan and billing interval. Reopen it to continue.');
        }
        return pending;
      }
      await tx.insert(sandboxCheckouts).values({ accountId, providerEnv: env, ...input });
      return undefined;
    });

    if (pending) {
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
        ? checkout.cancelSandboxCheckout(transactionId, accountId, pending.plan, pending.billingInterval)
        : checkout.sandboxCheckoutStatus(transactionId, accountId, pending.plan, pending.billingInterval)).catch((error: unknown) => {
        if (error instanceof CheckoutTermsError) {
          throw new ConflictException('This checkout changed or has a customer attached. Check the transaction in Paddle before starting another checkout.');
        }
        throw new ServiceUnavailableException('Builtiz could not check your existing checkout. Try again in a minute.');
      });
      if (status === 'open') {
        if (pending.plan !== input.plan || pending.billingInterval !== input.billingInterval) throw existingCheckout();
        return { transactionId };
      }
      if (status === 'processing') throw waitingForPayment();
      if (status !== 'canceled' && typeof status !== 'object') throw uncertain();
      // Swap the exact resolved checkout into a fresh reservation. Two tabs can only reserve once.
      await inTransaction(this.db, async ({ db: tx }) => {
        await mayStart(tx);
        if (typeof status === 'object' && !await completedCheckoutEnded(tx, accountId, env, status)) throw waitingForPayment();
        const replaced = await tx.update(sandboxCheckouts).set({
          ...input, providerTransactionId: null, createdAt: new Date(),
        }).where(and(pendingFor(accountId, env), eq(sandboxCheckouts.providerTransactionId, transactionId)))
          .returning({ accountId: sandboxCheckouts.accountId });
        if (replaced.length === 0) throw staleCheckout();
      });
    }

    let transactionId: string;
    try {
      transactionId = await checkout.startSandboxCheckout(accountId, input.plan, input.billingInterval);
    } catch (error) {
      // A failed catalog read or an explicit Paddle validation rejection happened before any usable checkout.
      // All other failures leave the reservation in place until the transaction is reconciled in Paddle.
      if (!(error instanceof CheckoutPriceError) && !(error instanceof ProviderError && error.kind === 'refused' && error.status === 400)) throw uncertain();
      await this.db.delete(sandboxCheckouts).where(pendingFor(accountId, env));
      if (error instanceof CheckoutPriceError) throw new ServiceUnavailableException('Builtiz could not confirm the price. No checkout was opened.');
      throw new ServiceUnavailableException('Paddle could not open checkout. Contact support if this continues.');
    }
    await inTransaction(this.db, async ({ db: tx }) => {
      await lockPlan(tx, accountId);
      const saved = await tx.update(sandboxCheckouts).set({ providerTransactionId: transactionId })
        .where(and(pendingFor(accountId, env), sql`${sandboxCheckouts.providerTransactionId} is null`))
        .returning({ accountId: sandboxCheckouts.accountId });
      if (saved.length === 0) throw notAvailable();
      await tx.insert(checkoutTransactions).values({
        accountId, provider: 'paddle', providerEnv: env, providerTransactionId: transactionId, ...input,
      });
    });
    return { transactionId };
  }
}
