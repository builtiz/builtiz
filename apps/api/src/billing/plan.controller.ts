import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { CheckoutPlanStatus, StartCheckoutRequest, StartCheckoutResponse } from '@builtiz/contracts';
import { inTransaction, sandboxCheckouts, subscriptions, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, ne } from 'drizzle-orm';
import { currentAccount } from '../account.js';
import type { Networks } from '../networks/social-accounts.js';
import { DB, NETWORKS, SANDBOX_CHECKOUT } from '../tokens.js';
import { lockPlan } from './plans.js';
import { CheckoutPriceError, CheckoutTermsError, ProviderError, type SandboxCheckoutProvider } from './provider.js';

const notAvailable = () => new NotFoundException('Sandbox checkout is unavailable for this account.');
const existingCheckout = () => new ConflictException('There is an open sandbox checkout for a different plan or billing interval. Reopen that checkout or cancel its transaction in Paddle before switching.');
const waitingForPayment = () => new ConflictException('Builtiz is checking this checkout with Paddle. No new checkout was opened. Refresh your plan after the payment is confirmed.');
const uncertain = () => new ServiceUnavailableException({
  code: 'checkout_unconfirmed',
  message: 'Builtiz could not confirm whether Paddle opened a checkout. Check the transaction in Paddle before trying again.',
});
const alreadySubscribed = () => new ConflictException('This account already has a sandbox subscription. No new checkout was opened.');

function selection(body: unknown): StartCheckoutRequest {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : undefined;
  if ((fields?.plan !== 'builder' && fields?.plan !== 'pro') || (fields.billingInterval !== 'month' && fields.billingInterval !== 'year')) {
    throw new BadRequestException('Choose Builder or Pro and monthly or yearly billing. No checkout was opened.');
  }
  return { plan: fields.plan, billingInterval: fields.billingInterval };
}

async function currentSubscription(db: Database | TxDatabase, accountId: string) {
  const [subscription] = await db.select({ plan: subscriptions.plan, status: subscriptions.status, interval: subscriptions.billingInterval }).from(subscriptions).where(and(
    eq(subscriptions.accountId, accountId),
    eq(subscriptions.providerEnv, 'sandbox'),
    ne(subscriptions.status, 'canceled'),
  )).limit(1);
  return subscription;
}

@Controller('plan')
export class PlanController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(SANDBOX_CHECKOUT) private readonly checkout: SandboxCheckoutProvider | null,
  ) {}

  @Get()
  async status(@Req() request: object): Promise<CheckoutPlanStatus> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    const unavailable = { plan: null, checkoutAvailable: false } as const;
    if (billing?.mode !== 'sandbox' || !billing.accounts?.includes(accountId)) return unavailable;
    const plan = await billing.planOf(this.db, accountId);
    if (!plan) return unavailable;
    // A sandbox allowlist can also assign a plan without a payment. Only a stored active subscription confirms it.
    const subscription = await currentSubscription(this.db, accountId);
    return {
      plan: plan.name,
      checkoutAvailable: this.checkout?.env === 'sandbox' && plan.name === 'free' && !subscription,
      ...(subscription?.status === 'active' && subscription.plan === plan.name ? { activeInterval: subscription.interval } : {}),
    };
  }

  @Post('checkout')
  @HttpCode(200)
  async start(@Req() request: object, @Body() body: unknown): Promise<StartCheckoutResponse> {
    const accountId = currentAccount(request);
    const billing = this.networks.billing;
    const checkout = this.checkout;
    if (billing?.mode !== 'sandbox' || !billing.accounts?.includes(accountId) || checkout?.env !== 'sandbox') throw notAvailable();
    const input = selection(body);

    // Commit the reservation first. Local failures or ambiguous remote replies cannot trigger a duplicate create.
    const reserve = () => inTransaction(this.db, async ({ db: tx }) => {
      await lockPlan(tx, accountId);
      if (await currentSubscription(tx, accountId)) throw alreadySubscribed();
      if ((await billing.planOf(tx, accountId))?.name !== 'free') throw notAvailable();
      const [pending] = await tx.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, accountId));
      if (pending) return pending;
      await tx.insert(sandboxCheckouts).values({ accountId, ...input });
      return undefined;
    });

    const pending = await reserve();
    if (pending) {
      if (!pending.providerTransactionId) throw uncertain();
      const transactionId = pending.providerTransactionId;
      const status = await checkout.sandboxCheckoutStatus(transactionId, accountId, pending.plan, pending.billingInterval).catch((error: unknown) => {
        if (error instanceof CheckoutTermsError) {
          throw new ConflictException('This sandbox checkout changed or has a customer attached. Check the transaction in Paddle before starting another checkout.');
        }
        throw new ServiceUnavailableException('Builtiz could not check your existing sandbox checkout. Try again in a minute.');
      });
      if (status === 'open') {
        if (pending.plan !== input.plan || pending.billingInterval !== input.billingInterval) throw existingCheckout();
        return { transactionId };
      }
      if (status === 'processing') throw waitingForPayment();
      // Only Paddle's confirmed cancellation allows another checkout.
      const removed = await this.db.delete(sandboxCheckouts).where(and(
        eq(sandboxCheckouts.accountId, accountId), eq(sandboxCheckouts.providerTransactionId, transactionId),
      )).returning({ accountId: sandboxCheckouts.accountId });
      if (removed.length === 0 || await reserve()) throw uncertain();
    }

    let transactionId: string;
    try {
      transactionId = await checkout.startSandboxCheckout(accountId, input.plan, input.billingInterval);
    } catch (error) {
      // A failed catalog read or an explicit Paddle validation rejection happened before any usable checkout.
      // All other failures leave the reservation in place until the transaction is reconciled in Paddle.
      if (!(error instanceof CheckoutPriceError) && !(error instanceof ProviderError && error.kind === 'refused' && error.status === 400)) throw uncertain();
      await this.db.delete(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, accountId));
      if (error instanceof CheckoutPriceError) throw new ServiceUnavailableException('Builtiz could not confirm the sandbox price. No checkout was opened.');
      throw new ServiceUnavailableException('Paddle refused the sandbox checkout. Check its sandbox setup before trying again.');
    }
    const saved = await this.db.update(sandboxCheckouts).set({ providerTransactionId: transactionId })
      .where(eq(sandboxCheckouts.accountId, accountId)).returning({ accountId: sandboxCheckouts.accountId });
    if (saved.length === 0) throw notAvailable();
    return { transactionId };
  }
}
