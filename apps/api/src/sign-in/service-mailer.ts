import type { CallLimits } from '../call-limit.js';
import { reportError, type ErrorPlace } from '../error-reports.js';
import { cappedMailer, MAIL_SERVICE_ROUTE, reportingMailer, type EmailCaps, type Mailer, type MailNotSent, type RecipientCount } from './mailer.js';

/** One kind of failure is reported once in this long: sign-in emails pass our caps, so anyone can ask for many while the service is down. */
const REPORT_REST_MS = 10 * 60_000;

/**
 * The mailer the API and the worker both send with: our caps outside, the mail service's failures reported inside. An
 * email held by a cap never reaches the service, so it is reported as the cap and not twice.
 */
export function serviceMailer(
  service: Mailer,
  limits: CallLimits,
  caps: EmailCaps,
  where: ErrorPlace['where'],
  recipientKey?: (to: string, kind: RecipientCount) => string,
  clock: () => number = Date.now,
): Mailer {
  const reportedAt = new Map<MailNotSent['code'], { at: number; held: number }>();
  const report = (failed: MailNotSent) => {
    const now = clock();
    const last = reportedAt.get(failed.code);
    if (last && now - last.at < REPORT_REST_MS) {
      last.held += 1;
      return;
    }
    // A report that was not sent is tried again with the next email.
    if (reportError(failed, { where, route: MAIL_SERVICE_ROUTE, each: true }) === 'dropped') return;
    if (last?.held) console.error(`[email] ${failed.code}: ${last.held} more since the last report`);
    reportedAt.set(failed.code, { at: now, held: 0 });
  };
  return cappedMailer(reportingMailer(service, report), limits, caps, (reached) => reportError(reached, { where, route: 'email-cap', each: true }), console.error, recipientKey);
}
