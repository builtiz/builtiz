import { createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { FakeNetwork } from './fake-network.js';
import { publishPost } from './publisher.js';

/**
 * The always-on publishing worker. Same image as the API, different command.
 * Connects to Postgres directly (not through a transaction pooler).
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const { db, pool } = createDb(databaseUrl);
  const queue = await createQueue(databaseUrl, { pollingIntervalSeconds: 1 });
  const network = new FakeNetwork();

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
