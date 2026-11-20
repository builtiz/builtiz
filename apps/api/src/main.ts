import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { createApp } from './app.module.js';
import { port, requireEnv } from './config.js';
import { parseProxySecrets } from './proxy-secret.js';

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  // Read first, so a bad value stops the start before anything connects.
  const proxySecrets = parseProxySecrets(process.env.PROXY_SECRETS);
  // A person is waiting on the API, so it gives up sooner than the worker does.
  const { db, pool } = createDb(databaseUrl, 5, 'builtiz-api', { connectionTimeoutMs: 2_000, queryTimeoutMs: 12_000 });
  // The API only sends jobs: it reaches Postgres through a transaction pooler, so it never supervises the queue.
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  const queue = await createQueue(connectionString, { role: 'api', applicationName: 'builtiz-api-queue', ...(ssl ? { ssl } : {}) });
  const app = await createApp({ db, queue, proxySecrets });

  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down`);
    await app.close();
    await queue.stop();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  await app.listen(port(), '0.0.0.0');
  console.log(`[api] listening on ${port()}`);
}

main().catch((error) => {
  console.error('[api] failed to start', error);
  process.exit(1);
});
