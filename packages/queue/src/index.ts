/**
 * The only module that knows which queue library Builtiz uses.
 * Everything else calls these functions, so the queue can move off the
 * main database later (or to another library) without touching callers.
 * Settings and why: docs/architecture.md, "How a post goes out".
 */
import { setTimeout as delay } from 'node:timers/promises';
import { PgBoss, type ConstructorOptions, type Job } from 'pg-boss';

export const PUBLISH_QUEUE = 'publish-post';
export const CHECK_QUEUE = 'check-post';
export const SWEEP_QUEUE = 'sweep';
export const BILLING_QUEUE = 'billing-event';
export const MEDIA_QUEUE = 'media-convert';
/** Videos have their own queue: converting one takes minutes, and must never wait behind, or hold up, an image. */
export const VIDEO_QUEUE = 'video-convert';

/** A publish job carries only the post's ID; the worker reads everything else when it runs. */
export interface PublishJobData {
  postId: string;
}
export interface CheckJobData {
  postId: string;
}
/** A billing job carries only the `billing_events` row's id; the job reads the provider's state itself. */
export interface BillingJobData {
  billingEventId: string;
}

/** A media job carries only the `media` row's id; the job reads the upload from storage itself. */
export interface MediaJobData {
  mediaId: string;
}

/** Runs raw SQL on a caller's connection, typically inside the caller's transaction. */
export interface SqlExecutor {
  executeSql(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export type PublishHandler = (data: PublishJobData, signal: AbortSignal) => Promise<void>;
export type CheckHandler = (data: CheckJobData, signal: AbortSignal) => Promise<void>;
export type BillingHandler = (data: BillingJobData) => Promise<void>;
export type MediaHandler = (data: MediaJobData) => Promise<void>;
export type VideoHandler = (data: MediaJobData, signal: AbortSignal) => Promise<void>;

export interface Queue {
  stop(): Promise<void>;
  /**
   * Queues a publish job for the post. One job per `lane` runs at a time: the lane is the post's social
   * account (the Builtiz account's id for the test network), so a slow send on LinkedIn never holds back a
   * Bluesky post due at the same minute (One post to several accounts, 24 Nov 2026).
   * With `executor`, the job is written on the caller's connection, so it
   * commits or rolls back with the caller's transaction.
   */
  schedulePublish(postId: string, lane: string, at: Date, executor?: SqlExecutor): Promise<string | null>;
  /** Queues a read-only check of an unconfirmed post. Safe to send twice. */
  scheduleCheck(postId: string, at: Date, executor?: SqlExecutor): Promise<string | null>;
  /**
   * Queues the work of a payment provider's webhook, recorded in `billing_events`. Safe to send twice: the job does
   * nothing for an event already worked. With `executor`, written in the caller's transaction.
   */
  scheduleBillingEvent(billingEventId: string, executor?: SqlExecutor): Promise<string | null>;
  startBillingWorker(handler: BillingHandler): Promise<void>;
  /** Whether a billing event already has a job waiting, retrying or running: then it is not queued again. */
  billingEventQueued(billingEventId: string): Promise<boolean>;
  /**
   * Queues the check of one uploaded file (read it, refuse it or store it converted). Safe to send twice: the job
   * does nothing for a file already checked. With `executor`, written in the caller's transaction.
   */
  scheduleMediaConvert(mediaId: string, executor?: SqlExecutor): Promise<string | null>;
  /** One file at a time on a worker: converting a large photo takes most of a small machine's memory. */
  startMediaWorker(handler: MediaHandler): Promise<void>;
  /** Queues the check of one uploaded video, on the video queue. Safe to send twice, as for an image. */
  scheduleVideoConvert(mediaId: string, executor?: SqlExecutor): Promise<string | null>;
  /** One video at a time on a worker; `signal` aborts at the run's ceiling, so the converter can stop. */
  startVideoWorker(handler: VideoHandler): Promise<void>;
  startPublishWorker(handler: PublishHandler): Promise<void>;
  startCheckWorker(handler: CheckHandler): Promise<void>;
  /** Runs `handler` on the sweep schedule (every 5 minutes), one run at a time across all workers. */
  startSweeper(handler: () => Promise<void>): Promise<void>;
}

/**
 * api: sends jobs only (it reaches Postgres through a transaction pooler, so it never supervises).
 * worker: runs jobs, watches heartbeats and expiry, keeps the sweep schedule.
 */
export type QueueRole = 'api' | 'worker';

/** TLS settings for the queue's own connections, the same as the app's (DATABASE_CA_FILE). */
export type QueueSsl = ConstructorOptions['ssl'];

export interface QueueOptions {
  role: QueueRole;
  ssl?: QueueSsl;
  /** Names the queue's connections in pg_stat_activity, e.g. builtiz-worker-queue. */
  applicationName?: string;
  /** How often an idle worker checks for due jobs. pg-boss minimum is 0.5. */
  pollingIntervalSeconds?: number;
  /** Publish jobs one worker runs at once. */
  publishConcurrency?: number;
}

/** Heartbeat, expiry and the 5-minute ceiling for publish jobs. */
const PUBLISH_SETTINGS = {
  policy: 'singleton', // one active job per singletonKey (the post's lane: its social account), enforced by a unique index
  // A run that throws, or whose worker lost it (it died, or the database handed out the job after
  // the worker had stopped waiting for the reply), runs again after 5, 10, then 20 s. A repeat is
  // harmless: the post's claim lets only one run reach the network. A "not sent" outcome does not
  // throw; it schedules a fresh job with its back-off instead.
  retryLimit: 3,
  retryDelay: 5,
  retryBackoff: true,
  retryDelayMax: 60,
  expireInSeconds: 300, // the hard ceiling for one run; pg-boss aborts job.signal at it
  heartbeatSeconds: 90, // a run whose worker stopped beating is failed after this, plus the monitor interval
} as const;

const CHECK_SETTINGS = {
  // A check only reads, so pg-boss's own retries are safe: growing waits up to about 6 hours.
  retryLimit: 12,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 3600,
  expireInSeconds: 120,
} as const;

// The provider's answer can be slow or down for a while: growing waits up to an hour, for about a day in all. A run
// only reads the provider and writes the newest state, so a repeat is harmless.
const BILLING_SETTINGS = {
  retryLimit: 30,
  retryDelay: 30,
  retryBackoff: true,
  retryDelayMax: 3600,
  expireInSeconds: 120,
} as const;
// Reading the upload and writing the stored file can fail for a moment (storage, memory): a few tries, minutes apart.
// A repeat is harmless: a file already checked is left alone. A file still unchecked after these is refused by the sweep.
const MEDIA_SETTINGS = { retryLimit: 4, retryDelay: 15, retryBackoff: true, retryDelayMax: 300, expireInSeconds: 120 } as const;
// Converting a video takes minutes on a small machine (measured: docs/research/2026-12-14-media-and-networks/
// 7-video-base.md). A run whose worker died is seen by its missed heartbeat; one that runs past the ceiling is
// aborted. A repeat is harmless: a video already checked is left alone.
const VIDEO_SETTINGS = { retryLimit: 2, retryDelay: 60, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 3600, heartbeatSeconds: 120 } as const;
/** The queue's ceiling for one sweep: past it the sweep is called lost. The worker stops starting steps before it (sweep-steps.ts). */
export const SWEEP_EXPIRE_SECONDS = 240;
const SWEEP_SETTINGS = { policy: 'singleton', retryLimit: 0, expireInSeconds: SWEEP_EXPIRE_SECONDS } as const;
export const SWEEP_CRON = '*/5 * * * *';

/** Seconds a stopping worker waits for runs in flight; inside the host's 90 s window. */
export const STOP_TIMEOUT_MS = 80_000;

function bossOptions(
  connectionString: string,
  applicationName: string | undefined,
  ssl: QueueSsl | undefined,
  extra: Partial<ConstructorOptions>,
): ConstructorOptions {
  // pg-boss hands its options to node-postgres as they are. These two bound a call on a
  // frozen connection (pg-boss carries on at its next poll) and let the system notice a dead peer.
  const passedThrough: Record<string, unknown> = { query_timeout: 60_000, keepAlive: true, keepAliveInitialDelayMillis: 10_000 };
  return {
    ...passedThrough,
    connectionString,
    max: 4,
    ...(ssl ? { ssl } : {}),
    ...(applicationName ? { application_name: applicationName } : {}),
    ...extra,
  };
}

/**
 * True when pg-boss refused to start because its tables are missing or older than this
 * build: the migrations have not run yet. Any other error (the database is unreachable,
 * a wrong password) is not something waiting fixes.
 */
export function isQueueNotReady(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return message === 'pg-boss is not installed' || message === 'pg-boss database requires migrations';
}

/** One bounded queue diagnostic: a driver error can include a database URL, query values or provider detail. */
export function queueErrorLine(_error: unknown): string {
  return '[queue] error; private details omitted';
}

function logErrors(boss: PgBoss): void {
  // pg-boss reports lost connections and failed polls here and carries on.
  boss.on('error', (error: unknown) => console.error(queueErrorLine(error)));
}

/**
 * Installs or upgrades pg-boss's tables and creates the queues with their settings.
 * Runs with the migrations, before a deploy, on a session connection.
 */
export async function installQueue(connectionString: string, options: { ssl?: QueueSsl } = {}): Promise<void> {
  const boss = new PgBoss(
    bossOptions(connectionString, 'builtiz-migrate', options.ssl, { supervise: false, schedule: false, migrate: true, bamIntervalSeconds: 10 }),
  );
  logErrors(boss);
  await boss.start();
  try {
    for (const [name, settings] of [
      [PUBLISH_QUEUE, PUBLISH_SETTINGS],
      [CHECK_QUEUE, CHECK_SETTINGS],
      [SWEEP_QUEUE, SWEEP_SETTINGS],
      [BILLING_QUEUE, BILLING_SETTINGS],
      [MEDIA_QUEUE, MEDIA_SETTINGS],
      [VIDEO_QUEUE, VIDEO_SETTINGS],
    ] as const) {
      const existing = await boss.getQueue(name);
      if (!existing) {
        await boss.createQueue(name, settings);
      } else {
        // The policy is fixed at creation; every other setting can follow the code.
        const { policy, ...rest } = settings as Record<string, unknown>;
        if (policy && existing.policy !== policy) {
          throw new Error(
            `Queue ${name} was created with the ${existing.policy} policy, and this version needs ${policy}. ` +
              'pg-boss cannot change a policy in place: empty and delete the queue, then migrate again.',
          );
        }
        await boss.updateQueue(name, rest);
      }
    }
    await boss.schedule(SWEEP_QUEUE, SWEEP_CRON);
    // pg-boss only runs background migration commands while migrate is enabled. The
    // ordinary API and workers disable it, so stay connected until those commands finish.
    const deadline = performance.now() + 90_000;
    while ((await boss.getBamStatus()).some((row) => row.status !== 'completed')) {
      if (performance.now() >= deadline) throw new Error('Queue background migrations did not finish. If an index build was interrupted, retry after five minutes and confirm no build is still running.');
      await delay(500);
    }
    // A completed migration record is not proof that the index is still usable.
    const { rows } = await boss.getDb().executeSql(`
      SELECT NOT EXISTS (
        SELECT 1 FROM (
          SELECT 'job_common' AS table_name
          UNION SELECT table_name FROM pgboss.queue WHERE partition = true
        ) expected
        WHERE NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_index ix
          JOIN pg_catalog.pg_class tbl ON tbl.oid = ix.indrelid
          JOIN pg_catalog.pg_namespace ns ON ns.oid = tbl.relnamespace
          JOIN pg_catalog.pg_class idx ON idx.oid = ix.indexrelid
          WHERE ns.nspname = 'pgboss' AND tbl.relname = expected.table_name
            AND idx.relname = expected.table_name || '_i18'
            AND ix.indisvalid AND ix.indisready
        )
      ) AS ready
    `);
    if (rows[0]?.ready !== true) throw new Error('Queue migration index is missing or invalid; repair it before deploying.');
  } finally {
    await boss.stop({ graceful: false });
  }
}

export async function createQueue(connectionString: string, options: QueueOptions): Promise<Queue> {
  const worker = options.role === 'worker';
  const boss = new PgBoss(
    bossOptions(connectionString, options.applicationName, options.ssl, {
      migrate: false,
      supervise: worker,
      schedule: worker,
      // Heartbeat and expiry sweeps run on the larger of these two; 15 s keeps a dead
      // worker's job detected about 105 s after its last beat instead of 150 s.
      superviseIntervalSeconds: 15,
      monitorIntervalSeconds: 15,
    }),
  );
  logErrors(boss);
  try {
    await boss.start();
  } catch (error) {
    // Close what start() opened, so a caller that waits and tries again leaks no connections.
    await boss.stop({ graceful: false }).catch(() => {});
    throw error;
  }

  const pollingIntervalSeconds = options.pollingIntervalSeconds ?? 1;

  return {
    async stop() {
      await boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
    },
    async schedulePublish(postId, lane, at, executor) {
      return boss.send(PUBLISH_QUEUE, { postId } satisfies PublishJobData, {
        startAfter: at,
        singletonKey: lane,
        ...(executor ? { db: executor } : {}),
      });
    },
    async scheduleCheck(postId, at, executor) {
      return boss.send(CHECK_QUEUE, { postId } satisfies CheckJobData, {
        startAfter: at,
        ...(executor ? { db: executor } : {}),
      });
    },
    async scheduleBillingEvent(billingEventId, executor) {
      return boss.send(BILLING_QUEUE, { billingEventId } satisfies BillingJobData, { ...(executor ? { db: executor } : {}) });
    },
    async billingEventQueued(billingEventId) {
      const jobs = await boss.findJobs<BillingJobData>(BILLING_QUEUE, { data: { billingEventId }, limit: 20 });
      return jobs.some((job) => job.state === 'created' || job.state === 'retry' || job.state === 'active');
    },
    async startBillingWorker(handler) {
      await boss.work<BillingJobData>(BILLING_QUEUE, { pollingIntervalSeconds: 2, localConcurrency: 2 }, async (jobs) => {
        for (const job of jobs) await handler(job.data);
      });
    },
    async scheduleMediaConvert(mediaId, executor) {
      return boss.send(MEDIA_QUEUE, { mediaId } satisfies MediaJobData, { ...(executor ? { db: executor } : {}) });
    },
    async startMediaWorker(handler) {
      await boss.work<MediaJobData>(MEDIA_QUEUE, { pollingIntervalSeconds: 1, localConcurrency: 1, batchSize: 1 }, async (jobs) => {
        for (const job of jobs) await handler(job.data);
      });
    },
    async scheduleVideoConvert(mediaId, executor) {
      return boss.send(VIDEO_QUEUE, { mediaId } satisfies MediaJobData, { ...(executor ? { db: executor } : {}) });
    },
    async startVideoWorker(handler) {
      await boss.work<MediaJobData>(VIDEO_QUEUE, { pollingIntervalSeconds: 2, localConcurrency: 1, batchSize: 1, heartbeatRefreshSeconds: 30 }, async (jobs) => {
        for (const job of jobs) await handler(job.data, job.signal);
      });
    },
    async startPublishWorker(handler) {
      await boss.work<PublishJobData>(
        PUBLISH_QUEUE,
        {
          pollingIntervalSeconds,
          localConcurrency: options.publishConcurrency ?? 10,
          batchSize: 1,
          heartbeatRefreshSeconds: 15,
        },
        async (jobs: Job<PublishJobData>[]) => {
          for (const job of jobs) await handler(job.data, job.signal);
        },
      );
    },
    async startCheckWorker(handler) {
      await boss.work<CheckJobData>(CHECK_QUEUE, { pollingIntervalSeconds: 5, localConcurrency: 2 }, async (jobs) => {
        for (const job of jobs) await handler(job.data, job.signal);
      });
    },
    async startSweeper(handler) {
      await boss.work(SWEEP_QUEUE, { pollingIntervalSeconds: 10 }, async () => {
        await handler();
      });
    },
  };
}
