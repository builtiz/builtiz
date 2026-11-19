import { createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { createApp } from './app.module.js';
import { port, requireEnv } from './config.js';

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  const { db, pool } = createDb(databaseUrl);
  const queue = await createQueue(databaseUrl);
  const app = await createApp({ db, queue });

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
