/**
 * The only module that knows which queue library Builtiz uses.
 * Everything else calls these functions, so the queue can move off the
 * main database later (or to another library) without touching callers.
 */
import { PgBoss } from 'pg-boss';

export const PUBLISH_QUEUE = 'publish-post';

export interface PublishJobData {
  postId: string;
}

/** Runs raw SQL on a caller's connection, typically inside the caller's transaction. */
export interface SqlExecutor {
  executeSql(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface Queue {
  stop(): Promise<void>;
  /**
   * Queues the publish job. With `executor`, the job is written on the caller's
   * connection, so it commits or rolls back with the caller's transaction.
   */
  schedulePublish(postId: string, at: Date, executor?: SqlExecutor): Promise<string | null>;
  startPublishWorker(handler: (data: PublishJobData) => Promise<void>): Promise<void>;
}

export interface QueueOptions {
  /** How often an idle worker checks for due jobs. pg-boss minimum is 0.5. */
  pollingIntervalSeconds?: number;
  /** Names the queue's connections in pg_stat_activity, e.g. builtiz-worker-queue. */
  applicationName?: string;
}

export async function createQueue(connectionString: string, options: QueueOptions = {}): Promise<Queue> {
  const boss = new PgBoss({
    connectionString,
    max: 3,
    ...(options.applicationName ? { application_name: options.applicationName } : {}),
  });
  // pg-boss reports lost connections and failed polls here and carries on.
  // Log the message and code only: the full error holds connection internals.
  boss.on('error', (error: unknown) => {
    const { message, code } = error as { message?: string; code?: string };
    console.error(`[queue] error${code ? ` ${code}` : ''}: ${message ?? String(error)}`);
  });
  await boss.start();
  // Retries cover failures before the network call. The publish step itself
  // is guarded by the post's status, so a retried job never posts twice.
  await boss.createQueue(PUBLISH_QUEUE, { retryLimit: 3, retryDelay: 30, retryBackoff: true });

  const pollingIntervalSeconds = options.pollingIntervalSeconds ?? 2;

  return {
    async stop() {
      await boss.stop({ graceful: true });
    },
    async schedulePublish(postId, at, executor) {
      return boss.send(PUBLISH_QUEUE, { postId } satisfies PublishJobData, {
        startAfter: at,
        ...(executor ? { db: executor } : {}),
      });
    },
    async startPublishWorker(handler) {
      await boss.work<PublishJobData>(PUBLISH_QUEUE, { pollingIntervalSeconds }, async (jobs) => {
        for (const job of jobs) {
          await handler(job.data);
        }
      });
    },
  };
}
