import { createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { FakeNetwork } from './fake-network.js';
import { HttpFakeNetwork } from './http-fake-network.js';
import { publishPost } from './publisher.js';

/**
 * The always-on publishing worker. Same image as the API, different command.
 * Connects to Postgres directly (not through a transaction pooler).
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const { db, pool } = createDb(databaseUrl, 5, 'builtiz-worker');
  const queue = await createQueue(databaseUrl, { pollingIntervalSeconds: 1, applicationName: 'builtiz-worker-queue' });
  // Only fake networks exist today. FAKE_NETWORK_URL points the worker at the
  // out-of-process fake network the load test runs.
  const fakeNetworkUrl = process.env.FAKE_NETWORK_URL;
  const network = fakeNetworkUrl ? new HttpFakeNetwork(fakeNetworkUrl) : new FakeNetwork();

  await queue.startPublishWorker(async ({ postId }) => {
    const result = await publishPost(db, network, postId);
    console.log(`[worker] ${postId}: ${result}`);
  });
  console.log('[worker] started');

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal} received, finishing current jobs`);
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
