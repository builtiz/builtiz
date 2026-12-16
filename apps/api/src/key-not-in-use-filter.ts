import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import type { Database } from '@builtiz/db';
import { reportError } from './error-reports.js';
import { KEY_NOT_IN_USE_JOB, recordRun, SWEEP_SECONDS } from './job-runs.js';
import { KeyNotInUse } from './networks/secrets.js';

/** What a person is told when a sign-in cannot be saved for this API's key: nothing of the setting, only what is true for them. */
export const CANNOT_SAVE_SIGN_IN = "Builtiz can't connect accounts right now. Nothing was connected. Try again later.";

/**
 * A route that met `KeyNotInUse` (this API may not store with its newest key: its record is gone or another, as after
 * a restore without a restart): the person gets a plain sentence, never the framework's error page; the status check
 * is told (`newest-key-not-in-use`), since only whoever runs this copy can put it right. Answered as 500, which the
 * web app reads as "could not connect right now", not as 503, which it reads as "not turned on".
 */
@Catch(KeyNotInUse)
export class KeyNotInUseFilter implements ExceptionFilter {
  constructor(private readonly db: Database) {}

  async catch(exception: KeyNotInUse, host: ArgumentsHost): Promise<void> {
    console.error(`[api] ${exception.message}`);
    reportError(exception, { where: 'api', route: 'token-keys' });
    await recordRun(this.db, KEY_NOT_IN_USE_JOB, SWEEP_SECONDS).catch(() => undefined);
    host.switchToHttp().getResponse<Response>().status(500).json({ message: CANNOT_SAVE_SIGN_IN });
  }
}
