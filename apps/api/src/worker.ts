import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { FakeNetwork } from './fake-network.js';
import { HttpFakeNetwork } from './http-fake-network.js';
import { recordRun, startHeartbeat, SWEEP_SECONDS } from './job-runs.js';
import { checkPost, publishPost, type PublisherDeps } from './publisher.js';
import { waitForDatabase } from './startup.js';
import { sweep } from './sweeper.js';

/**
 * The always-on publishing worker. Same image as the API, different command.
 * Connects to Postgres directly (not through a transaction pooler).
 *
 * PUBLISH_CONCURRENCY: posts one worker sends at once (default 10).
 * PUBLISHING_PAUSED=true: claim nothing, for a restore or an incident (docs/backup-and-restore.md).
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const concurrency = Number(process.env.PUBLISH_CONCURRENCY ?? 10);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('PUBLISH_CONCURRENCY must be a whole number of 1 or more.');
  const paused = process.env.PUBLISHING_PAUSED === 'true';

  // One connection per post in flight, plus two for the check and the sweeper.
  const { db, pool } = createDb(databaseUrl, concurrency + 2, 'builtiz-worker');
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  // The host may start this worker before the API's pre-deploy step has migrated the database.
  const queue = await waitForDatabase({
    db,
    connect: () =>
      createQueue(connectionString, {
        role: 'worker',
        ...(ssl ? { ssl } : {}),
        pollingIntervalSeconds: 1,
        publishConcurrency: concurrency,
        applicationName: 'builtiz-worker-queue',
      }),
  });
  // Only fake networks exist today. FAKE_NETWORK_URL points the worker at the
  // out-of-process fake network the load test runs.
  const fakeNetworkUrl = process.env.FAKE_NETWORK_URL;
  const network = fakeNetworkUrl ? new HttpFakeNetwork(fakeNetworkUrl) : new FakeNetwork();
  const deps: PublisherDeps = { db, network, queue, paused: () => paused };

  await queue.startPublishWorker(async ({ postId }, signal) => {
    const result = await publishPost(deps, postId, signal);
    if (result !== 'posted' && result !== 'skipped') console.log(`[worker] ${postId}: ${result}`);
  });
  await queue.startCheckWorker(async ({ postId }) => {
    const result = await checkPost(deps, postId);
    console.log(`[worker] check ${postId}: ${result}`);
  });
  await queue.startSweeper(async () => {
    const result = await sweep(deps);
    await recordRun(db, 'sweep', SWEEP_SECONDS);
    if (Object.values(result).some((n) => n > 0)) console.log(`[worker] sweep ${JSON.stringify(result)}`);
  });
  // The status check reads this heartbeat to tell that the worker is alive.
  const stopHeartbeat = startHeartbeat(db);
  console.log(`[worker] started: ${concurrency} at once${paused ? ', publishing paused' : ''}`);

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal} received, finishing posts in flight`);
    stopHeartbeat();
    await queue.stop();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('[worker] failed to start', error);
  process.exit(1);
});
