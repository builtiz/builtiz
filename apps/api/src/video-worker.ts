import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { HEARTBEAT_SECONDS, recordRun, startHeartbeat, VIDEO_WORKER_JOB } from './job-runs.js';
import { closeErrorReports, isStopAbort, reportedJob, startErrorReports } from './error-reports.js';
import { storageFromEnv } from './media/storage.js';
import { videoConverterFromEnv } from './media/video-converter.js';
import { checkVideo } from './media/video.js';
import { refuseTransactionPooler, waitForDatabase } from './startup.js';
import { startupErrorLine } from './startup-error.js';

/**
 * The video worker: converts uploaded videos and does nothing else (Register 14 Dec: a worker of its own, so a long
 * conversion never shares a CPU with posting, and an untrusted file is never opened where the networks' keys are).
 * Same image as the API, its own command: `node apps/api/dist/video-worker.js`.
 *
 * It reports every 30 seconds (`job_runs`, name `video-worker`), and `/api/status` fails when it has been silent for
 * 2 minutes. A copy that stops running a video worker for good deletes that row, or the status check keeps failing.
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
  // The status check reads this heartbeat (status.ts): a video worker that has reported and goes silent is a problem
  // there, since uploads are still taken while none converts. A row of its own, never the posting worker's.
  const stopHeartbeat = startHeartbeat(db, HEARTBEAT_SECONDS * 1000, (database) => recordRun(database, VIDEO_WORKER_JOB, HEARTBEAT_SECONDS));
  console.log(`[video-worker] started: converting with ${converter.name}`);

  const shutdown = async (signal: string) => {
    console.log(`[video-worker] ${signal} received, stopping the video in progress`);
    stopping = true;
    // A video stopped part way is converted again from the start by the next run: nothing is stored until it is done.
    await queue.stop();
    // Beating until the video in progress has ended (up to 80 seconds), so a slow stop never reads as a silent worker.
    await stopHeartbeat();
    await closeErrorReports();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error(startupErrorLine('video-worker', error));
  process.exit(1);
});
