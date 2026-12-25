import { networkFailureLine } from './networks/private-log.js';
import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import type { Database } from '@builtiz/db';
import { noteKeyNotInUse } from './networks/connect-starts.js';
import { KeyNotInUse } from './networks/secrets.js';

/** What a caller of the API is told when a sign-in cannot be saved for this API's key: nothing of the setting. */
export const CANNOT_SAVE_SIGN_IN = "Builtiz can't connect accounts right now. Nothing was connected. Try again later.";

/**
 * A route that met `KeyNotInUse` (this API may not store with its newest key: its record is gone or another, as after
 * a restore without a restart): a plain sentence, never the framework's error page; the status check is told
 * (`newest-key-not-in-use`), since only whoever runs this copy can put it right. Only a connect and the start of a
 * sign-in on a network's page reach it. Answered as 500, not 503, which the web app reads as "not turned on"; the web
 * app shows its own words for a 500 (docs/architecture.md, "Token keys").
 */
@Catch(KeyNotInUse)
export class KeyNotInUseFilter implements ExceptionFilter {
  constructor(private readonly db: Database) {}

  async catch(exception: KeyNotInUse, host: ArgumentsHost): Promise<void> {
    const response = host.switchToHttp().getResponse<Response>();
    try {
      await noteKeyNotInUse(this.db, exception);
      response.status(500).json({ message: CANNOT_SAVE_SIGN_IN });
    } catch (failure) {
      console.error(networkFailureLine({ kind: 'key_refusal_response' }));
      // Never left without an answer, and never a throw from here: that would stop the API.
      try {
        if (!response.headersSent) response.status(500).json({ message: CANNOT_SAVE_SIGN_IN });
      } catch {
        // Nothing more can be sent.
      }
    }
  }
}
