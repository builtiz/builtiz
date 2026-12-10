import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { commitOf } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { outageOver, reportOutage } from './error-reports.js';
import { judge, readSnapshot, type Status } from './status.js';
import { DB } from './tokens.js';

@Controller()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Database) {}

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
   * For an uptime check and a container health check; open like the other health paths.
   */
  @Get('status')
  async status(): Promise<Status> {
    let result: Status;
    try {
      result = judge(await readSnapshot(this.db));
      outageOver('status');
    } catch (error) {
      // Answered with a 503, so the error filter never sees it: reported here, once per outage (the uptime check
      // polls it every minute).
      reportOutage('status', error, { where: 'api', route: 'GET /api/status' });
      throw new ServiceUnavailableException({ status: 'failing', problems: ['The database did not answer.'] });
    }
    if (result.status !== 'ok') throw new ServiceUnavailableException(result);
    return result;
  }

  /** Readiness: the database answers too. */
  @Get('readyz')
  async readyz(): Promise<{ status: 'ok' }> {
    try {
      await this.db.execute(sql`select 1`);
      return { status: 'ok' };
    } catch {
      // Not reported: the host polls this every few seconds, and its 503 already tells the host. /api/status reports
      // the same outage, once.
      throw new ServiceUnavailableException({ status: 'database unavailable' });
    }
  }
}
