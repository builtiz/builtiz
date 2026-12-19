// Offline source preflight. Run after building the workspace packages with
// node scripts/check-billing-launch.mjs. No .env, provider requests or database.
// Passing these necessary code checks never authorizes a deployment or verifies a hosted account.
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const apps = new URL('../apps/', import.meta.url);

// Exercise the checkout sources in this checkout, never stale app dist files. Resolve the
// API's .js imports and the web app's extensionless imports only inside their source trees.
export async function loadSources() {
  const hook = registerHooks({
    resolve(id, context, next) {
      if (context.parentURL?.startsWith(apps.href) && context.parentURL.endsWith('.ts') && id.startsWith('.')) {
        return next(id.endsWith('.js') ? id.slice(0, -3) + '.ts' : id + '.ts', context);
      }
      return next(id, context);
    },
    load(url, context, next) {
      if (!url.startsWith(apps.href) || !url.endsWith('.ts')) return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, experimentalDecorators: true },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    },
  });
  try {
    const [plans, pricing, account, controller, phase, job, paddle, tables] = await Promise.all([
      import('../apps/api/src/billing/plans.ts'),
      import('../apps/web/lib/site-pricing.ts'),
      import('../apps/api/src/account.ts'),
      import('../apps/api/src/billing/plan.controller.ts'),
      import('../apps/web/lib/site-phase.ts'),
      import('../apps/api/src/billing/billing-job.ts'),
      import('../apps/api/src/billing/paddle.ts'),
      import(pathToFileURL(createRequire(new URL('api/package.json', apps)).resolve('@builtiz/db')).href),
    ]);
    return {
      readBilling: plans.readBilling, billingFor: plans.billingFor, pricingStatus: pricing.pricingStatus,
      SIGNED_IN: account.SIGNED_IN, PlanController: controller.PlanController, phaseFrom: phase.phaseFrom,
      workBillingEvent: job.workBillingEvent, readPaddleEnvelope: paddle.readPaddleEnvelope, tables,
    };
  } finally {
    hook.deregister();
  }
}

const person = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';

// No subscription, no pending transaction. No writes or provider methods exist on these fixtures.
const emptyAccount = {
  execute: async () => ({ rows: [{ signed_up: '2026-01-01T00:00:00Z', status: null }] }),
  select: () => ({ from: () => ({ where: () => Object.assign([], { limit: async () => [] }) }) }),
};

// Run a real worker refusal with a synthetic transaction, unrelated payer and in-memory
// event ledger. No network or subscription write method exists on this fixture.
export async function rejectsWrongPayer({ workBillingEvent, readPaddleEnvelope, billingFor, tables }) {
  const id = 'txn_' + '1'.repeat(26);
  const parsed = readPaddleEnvelope(Buffer.from(JSON.stringify({
    event_id: 'evt_' + '2'.repeat(26), event_type: 'transaction.completed',
    occurred_at: '2026-01-01T00:00:00Z', data: { id },
  })), 'live');
  if (!parsed.ok || parsed.envelope.event.kind !== 'checkout' || parsed.envelope.event.transactionId !== id) return false;
  const event = {
    provider: 'paddle', providerEnv: 'live', outcome: 'received', providerSubscriptionId: null,
    eventType: parsed.envelope.eventType, occurredAt: parsed.envelope.occurredAt, detail: parsed.envelope.event,
  };
  const rows = new Map([
    [tables.billingEvents, event],
    [tables.checkoutTransactions, { accountId: person, plan: 'builder', billingInterval: 'month' }],
  ]);
  let outcome;
  const db = {
    select: () => ({ from: (table) => ({ where: () => [rows.get(table)] }) }),
    update: (table) => {
      if (table !== tables.billingEvents) throw new Error('Unexpected update during checkout refusal');
      return { set: (values) => ({ where: () => { outcome = values; } }) };
    },
  };
  const reads = [];
  const provider = {
    provider: 'paddle', env: 'live',
    completedCheckout: async (transactionId) => {
      reads.push(transactionId);
      return { customerId: 'payer-a', subscriptionId: 'subscription-a', priceId: 'price' };
    },
    subscription: async (subscriptionId) => {
      reads.push(subscriptionId);
      return { id: subscriptionId, customerId: 'payer-b', priceId: 'price', accountId: person };
    },
    priceOf: () => ({ plan: 'builder', billingInterval: 'month' }),
  };
  const result = await workBillingEvent({ db, provider, billing: billingFor('live'), alarm: () => {} }, 'fixture');
  return result === 'refused' && outcome?.outcome === 'refused' && outcome.accountId === null &&
    reads.length === 2 && reads[0] === id && reads[1] === 'subscription-a';
}

export async function inspectLaunch(sources) {
  const { readBilling, billingFor, PlanController, SIGNED_IN, pricingStatus, phaseFrom } = sources;
  const config = { X_POST_CAPS: 'on', SENTRY_DSN: 'https://example@invalid.example/1' };
  const sandbox = readBilling({ ...config, BILLING: 'sandbox', BILLING_ACCOUNTS: other });
  const unlisted = await sandbox.planOf(emptyAccount, person);
  let startup;
  try {
    startup = readBilling({ ...config, BILLING: 'live' });
  } catch {
    // Keep testing the other gates even when startup refuses live mode.
  }
  // Give the plan route the most favorable case, independently of the startup refusal.
  const live = billingFor('live');
  const controller = new PlanController(emptyAccount, { billing: live }, { env: 'live' });
  const plan = await controller.status({ [SIGNED_IN]: { accountId: person } }, 'live');
  const blockers = [];
  if (startup?.mode !== 'live' || (await startup.planOf(emptyAccount, person))?.name !== 'free') {
    blockers.push('Live startup does not yet give a new account the Free plan.');
  }
  const storefront = {
    SIGNUPS: 'open', BILLING: 'live', PADDLE_LIVE_CLIENT_TOKEN: 'live_fixture',
    PADDLE_LIVE_PORTAL_URL: 'https://customer-portal.paddle.com/cpl_' + 'a'.repeat(26),
  };
  if (pricingStatus(storefront) !== 'open') blockers.push('Public pricing does not offer paid checkout.');
  if (plan?.plan !== 'free' || plan.checkoutAvailable !== true) blockers.push('The plan route does not offer checkout to a live Free account.');
  if (!(await rejectsWrongPayer(sources))) blockers.push('Could not verify that mismatched checkout and subscription customers are refused.');
  const warnings = [];
  if (phaseFrom('open') === 'open' && !unlisted) warnings.push('Opening signups in sandbox would leave unlisted accounts outside plan limits.');
  return { blockers, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { blockers, warnings } = await inspectLaunch(await loadSources());
    for (const warning of warnings) console.log('Warning:', warning);
    for (const blocker of blockers) console.log('Blocked:', blocker);
    if (blockers.length) process.exitCode = 1;
    else console.log('Local source checks passed. Hosted verification and release approval are still required.');
  } catch {
    console.error('Blocked: could not verify billing sources. Build workspace dependencies and check the probe against the current code.');
    process.exitCode = 1;
  }
}
