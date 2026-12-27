import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { commitOf } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { outageOver, reportOutage } from './error-reports.js';
import { judge, judgePublishing, readConfirmationCounts, readSnapshot, type ConfirmationCounts, type PublishingStatus, type Status } from './status.js';
import type { Networks } from './networks/social-accounts.js';
import { DB, NETWORKS, STATUS_KEPT_MS } from './tokens.js';

/**
 * Keeps an answer for `ms` and reads again after: the status check is open to anyone and never counted (an uptime
 * monitor must not be refused), so a flood of it costs one read of the database every `ms`, not one a call. A read
 * that throws is not kept. Calls that arrive while one read is under way share it.
 */
export function keptFor<T>(ms: number, read: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let kept: { at: number; answer: Promise<T> } | undefined;
  return () => {
    if (ms > 0 && kept && now() - kept.at < ms) return kept.answer;
    const answer = read();
    if (ms > 0) {
      const mine = { at: now(), answer };
      kept = mine;
      answer.catch(() => {
        if (kept === mine) kept = undefined;
      });
    }
    return answer;
  };
}

/** How long the readiness answer is kept on the real API. Short: the host acts on it within seconds. */
export const READY_KEPT_MS = 2_000;

/**
 * Whether the database answers, kept for `ms` whatever the answer: the readiness check is open to anyone and never
 * counted (the host polls it), so a flood of it costs one read every `ms` instead of one of the API's few
 * connections a call. A failing answer is kept as long, or a flood during an outage would ask the database each time.
 */
export function readyReader(db: Database, ms: number, now: () => number = Date.now): () => Promise<boolean> {
  return keptFor(ms, () => db.execute(sql`select 1`).then(() => true, () => false), now);
}

@Controller()
export class HealthController {
  private readonly snapshot: () => Promise<Status>;
  private readonly ready: () => Promise<boolean>;
  private readonly confirmationCounts: () => Promise<ConfirmationCounts>;
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(STATUS_KEPT_MS) keptMs: number,
    @Inject(NETWORKS) networks?: Networks,
  ) {
    this.snapshot = keptFor(keptMs, async () => judge(await readSnapshot(this.db)));
    this.confirmationCounts = keptFor(keptMs, () => readConfirmationCounts(this.db, networks?.billing?.mode));
    // Kept where the status answer is (the real API; tests read each time), for its own shorter while.
    this.ready = readyReader(this.db, Math.min(keptMs, READY_KEPT_MS));
  }

  /**
   * Liveness: the process answers. Also says which commit it runs (`commitOf`), so a merge can be checked live, here or
   * through the web app (9 Dec).
   */
  @Get('healthz')
  healthz(): { status: 'ok'; commit: string | null } {
    return { status: 'ok', commit: commitOf(process.env.RENDER_GIT_COMMIT) };
  }

  /**
   * Is posting working? Fails (503) when the worker has been silent for 2 minutes,
   * a post has waited 10 minutes past its time, or the clean-up check is late.
   * For an uptime check and a container health check; open like the other health paths, and never counted or
   * refused for volume (signed-in.guard.ts): its answer is kept for 10 seconds on the real API instead.
   */
  @Get('status')
  async status(): Promise<Status> {
    return this.checkStatus('status', this.snapshot);
  }

  /** Monitor publishing separately. Planned pauses must still allow recovery and deployment checks. */
  @Get('status/publishing')
  async publishing(): Promise<PublishingStatus> {
    return this.checkStatus('status/publishing', async () => {
      const [status, counts] = await Promise.all([this.snapshot(), this.confirmationCounts()]);
      return judgePublishing(status, counts);
    });
  }

  private async checkStatus<T extends Status>(route: 'status' | 'status/publishing', read: () => Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await read();
      outageOver(route);
    } catch (error) {
      // The error filter does not report an intentional 503. Report once per outage instead.
      reportOutage(route, error, { where: 'api', route: `GET /api/${route}` });
      throw new ServiceUnavailableException({ status: 'failing', problems: ['The database did not answer.'] });
    }
    if (result.status !== 'ok') throw new ServiceUnavailableException(result);
    return result;
  }

  /**
   * Readiness: the database answers too. Open and never counted, as the other health paths; its answer is kept for
   * 2 seconds on the real API (`readyReader`).
   */
  @Get('readyz')
  async readyz(): Promise<{ status: 'ok' }> {
    // Not reported when it fails: the host polls this every few seconds, and its 503 already tells the host.
    // /api/status reports the same outage, once.
    if (!(await this.ready())) throw new ServiceUnavailableException({ status: 'database unavailable' });
    return { status: 'ok' };
  }
}
