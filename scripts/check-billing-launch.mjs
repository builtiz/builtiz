// Offline source preflight. Run after building the workspace packages with
// node scripts/check-billing-launch.mjs. No .env, provider requests or database.
// Passing these necessary code checks never authorizes a deployment or verifies a hosted account.
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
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

const hostedRegistration = {
  'web-build-signups': 'open',
  'web-build-billing': 'live',
  'web-runtime-signups': 'open',
  'web-runtime-billing': 'live',
  'api-signups': 'open',
  'api-billing': 'live',
  'api-x-post-caps': 'on',
  'worker-billing': 'live',
  'worker-x-post-caps': 'on',
};

const billingStartupFixture = { X_POST_CAPS: 'on', SENTRY_DSN: 'https://example@invalid.example/1' };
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
  const sandbox = readBilling({ ...billingStartupFixture, BILLING: 'sandbox', BILLING_ACCOUNTS: other });
  const unlisted = await sandbox.planOf(emptyAccount, person);
  let startup;
  try {
    startup = readBilling({ ...billingStartupFixture, BILLING: 'live' });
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

// These declarations are the intended settings at the point registration opens. Passing this
// preflight proves only the selected policy in local sources, using no provider credentials.
export async function inspectHostedRegistration({ readBilling }, declarations) {
  const blockers = [];
  const freeOnly = declarations['api-billing'] === 'free' || declarations['worker-billing'] === 'free';
  const billingMode = freeOnly ? 'free' : 'live';
  const expected = freeOnly ? {
    ...hostedRegistration,
    'web-build-billing': 'off',
    'web-runtime-billing': 'off',
    'api-billing': 'free',
    'worker-billing': 'free',
  } : hostedRegistration;
  for (const [option, required] of Object.entries(expected)) {
    const value = declarations[option];
    if (value === required) continue;
    const reason = (option === 'api-billing' || option === 'worker-billing') && (value === 'off' || value === 'sandbox')
      ? 'Billing off and unlisted sandbox accounts leave new accounts outside plan limits.'
      : 'Copy the explicit value from the intended hosted configuration.';
    blockers.push(`Hosted registration requires --${option}=${required}. ${reason}`);
  }
  if (blockers.length) return blockers;

  let billing;
  try {
    // The API and worker both use readBilling with the same declared mode and caps.
    // The DSN fixture isolates plan startup from actual reporting and provider readiness.
    billing = readBilling({ ...billingStartupFixture, BILLING: billingMode });
  } catch {
    return [`This release refuses ${billingMode} billing startup. Keep hosted signups closed until the selected mode passes its checks.`];
  }
  // In Free-only mode this fixture represents an account the signup flow already enrolled.
  const newAccount = freeOnly ? {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ createdAt: new Date('2026-01-01T00:00:00Z') }] }) }) }),
  } : emptyAccount;
  if (billing?.mode !== billingMode || (await billing.planOf(newAccount, person))?.name !== 'free') {
    return ['The API and worker billing policy must give a new account without a subscription the Free plan. Keep hosted signups closed.'];
  }
  return [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === '--hosted-registration') {
      let declarations;
      try {
        const options = Object.fromEntries(Object.keys(hostedRegistration).map((option) => [option, { type: 'string' }]));
        const { values, tokens } = parseArgs({ args: process.argv.slice(3), options, tokens: true });
        if (tokens.length !== Object.keys(values).length) throw new Error('Duplicate option');
        declarations = values;
      } catch {
        console.error('Blocked: hosted registration accepts each documented option once. Supply only the declared modes and X caps.');
        process.exitCode = 1;
      }
      if (declarations) {
        const blockers = await inspectHostedRegistration(await loadSources(), declarations);
        for (const blocker of blockers) console.log('Blocked:', blocker);
        if (blockers.length) process.exitCode = 1;
        else console.log('Declared settings pass the local registration check with a simulated account. This check does not verify enrollment in a database. Before opening signups, verify the serving configuration and rehearse creating an account and applying its limits. Run the separate checkout check before enabling payments.');
      }
    } else if (process.argv.length === 2) {
      const { blockers, warnings } = await inspectLaunch(await loadSources());
      for (const warning of warnings) console.log('Warning:', warning);
      for (const blocker of blockers) console.log('Blocked:', blocker);
      if (blockers.length) process.exitCode = 1;
      else console.log('Local source checks passed. Hosted verification and release approval are still required.');
    } else {
      console.error('Blocked: run the source check without options or use --hosted-registration with the documented options.');
      process.exitCode = 1;
    }
  } catch {
    console.error('Blocked: could not verify billing sources. Build workspace dependencies and check the probe against the current code.');
    process.exitCode = 1;
  }
}
