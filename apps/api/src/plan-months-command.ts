import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { fillPlanMonths } from './billing/billing-job.js';
import { loadBillingProvider } from './billing/paddle.js';
import { codeOf } from './delete-account.js';
import { requireEnv } from './config.js';
import { loadNetworks } from './networks/networks.js';

/**
 * Once, after migration 0027 (each person's own month for plan limits, Register 11 Dec 2026, 8 to 11): reads every
 * stored subscription from Paddle and fills its period start and its real stop time, then settles each account's
 * waiting posts by the new months (`fillPlanMonths`). Run it on the API's host, where BILLING and Paddle's keys are set.
 *
 *   node apps/api/dist/plan-months-command.js             what it would fill; changes nothing (Render's shell: no pnpm)
 *   node apps/api/dist/plan-months-command.js --confirm   fills them
 *
 * On a machine with the repo, `pnpm --filter @builtiz/api fill-plan-months [-- --confirm]` does the same.
 *
 * It prints counts only. Running it again is safe: a filled row is left alone. Exit code 0 when done, 1 on wrong use,
 * no billing here, or a subscription Paddle could not be asked about (run it again).
 */
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
if (args.some((arg) => arg !== '--confirm')) {
  console.error('[fill-plan-months] Use no option to see what it would fill, or --confirm to fill. Nothing was changed.');
  process.exit(1);
}

const networks = await loadNetworks(process.env);
const paddle = networks.billing ? loadBillingProvider(process.env, networks.billing.mode) : undefined;
if (!networks.billing || !paddle) {
  console.error('[fill-plan-months] BILLING is off here, so there is nothing to fill. Nothing was changed. Run it on the API\'s host.');
  process.exit(1);
}

const databaseUrl = process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL');
const { db, pool } = createDb(databaseUrl, 2, 'builtiz-fill-plan-months');
const { connectionString, ssl } = connectionSettings(databaseUrl);
// Settling sends a released post back to the queue: it sends jobs only, as the API does.
const queue = await createQueue(connectionString, { role: 'api', ...(ssl ? { ssl } : {}), applicationName: 'builtiz-fill-plan-months-queue' });
try {
  const tally = await fillPlanMonths({ db, queue, billing: networks.billing, provider: paddle.provider }, { confirm });
  console.log(
    `[fill-plan-months] Subscriptions read: ${tally.read}. ${confirm ? 'Filled' : 'To fill'}: ${tally.filled}. Newer at Paddle, ${confirm ? 'written' : 'to write'}: ${tally.applied}. Nothing to fill, or written meanwhile by a webhook: ${tally.unchanged}. Paddle could not be asked: ${tally.failed}. Accounts settled: ${tally.settled}.`,
  );
  if (!confirm && tally.filled + tally.applied > 0) console.log('[fill-plan-months] Dry run: nothing was changed. Add --confirm to fill.');
  if (tally.failed > 0) process.exitCode = 1;
} catch (error) {
  const kind = error instanceof Error ? error.name : typeof error;
  console.error(`[fill-plan-months] Failed: ${kind}, code ${codeOf(error) ?? 'none'}. Rows filled before it stay filled; run it again.`);
  process.exitCode = 1;
} finally {
  await queue.stop();
  await pool.end();
}
