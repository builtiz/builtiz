import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { closeErrorReports, isStopAbort, reportedJob, startErrorReports } from './error-reports.js';
import { storageFromEnv } from './media/storage.js';
import { videoConverterFromEnv } from './media/video-converter.js';
import { checkVideo } from './media/video.js';
import { refuseTransactionPooler, waitForDatabase } from './startup.js';

/**
 * The video worker: converts uploaded videos and does nothing else (Register 14 Dec: a worker of its own, so a long
 * conversion never shares a CPU with posting, and an untrusted file is never opened where the networks' keys are).
 * Same image as the API, its own command: `node apps/api/dist/video-worker.js`.
 *
 * It needs only the database and the storage: DATABASE_URL (a direct connection, as the worker's), the four STORAGE_
 * values, and FFmpeg in the image. It holds no TOKEN_KEYS and no network's app keys. Where it runs, the main worker
 * leaves VIDEO_OFFERED unset, so only this one takes the `video-convert` queue; where it does not, the main worker
 * converts with VIDEO_OFFERED=on (worker.ts). Which one converts is configuration, never code.
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  refuseTransactionPooler(databaseUrl);
  await startErrorReports(process.env, 'worker');
  const storage = storageFromEnv();
  if (!storage) throw new Error('The video worker needs the four STORAGE_ values: it reads each upload from storage and writes the converted file back.');
  // FFmpeg is checked before any job is taken: without it this worker refuses to start, and says why.
  const converter = await videoConverterFromEnv(process.env);

  // One video at a time: one connection for the job, one to spare.
  const { db, pool } = createDb(databaseUrl, 2, 'builtiz-video-worker');
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  const queue = await waitForDatabase({
    db,
    connect: () => createQueue(connectionString, { role: 'worker', ...(ssl ? { ssl } : {}), pollingIntervalSeconds: 2, applicationName: 'builtiz-video-worker-queue' }),
  });

  let stopping = false;
  await queue.startVideoWorker(async ({ mediaId }, signal) => {
    await reportedJob('video', () => checkVideo({ db, storage, converter }, mediaId, signal), (error) => isStopAbort(stopping, error, signal));
  });
  console.log(`[video-worker] started: converting with ${converter.name}`);

  const shutdown = async (signal: string) => {
    console.log(`[video-worker] ${signal} received, stopping the video in progress`);
    stopping = true;
    // A video stopped part way is converted again from the start by the next run: nothing is stored until it is done.
    await queue.stop();
    await closeErrorReports();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('[video-worker] failed to start', error);
  process.exit(1);
});
