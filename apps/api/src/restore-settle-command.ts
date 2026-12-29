import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { codeOf } from './delete-account.js';
import { emailRestored, restoredAccounts, settleRestore, WorkerRunning } from './restore-settle.js';
import { UnverifiedSettlement } from './restore-evidence.js';
import { smtpMailer } from './sign-in/mailer.js';

/**
 * The settle step of a restore from a backup, run by hand once on the restored copy, with the worker stopped: pausing
 * posting is not enough, and it refuses beside a worker that reported in the last 2 minutes
 * (docs/backup-and-restore.md, "A real restore"; `settleRestore`).
 *
 *   node apps/api/dist/restore-settle-command.js --backup-at <time>             what it would do; changes nothing
 *   node apps/api/dist/restore-settle-command.js --backup-at <time> --confirm   settles, then emails each affected person
 *   node apps/api/dist/restore-settle-command.js --backup-at <time> --email     only sends the email again, to everyone
 *                                                                               with a post this restore marked
 *
 * `<time>` is when the backup was made, with its zone: 2026-12-13T02:00:00Z. On a machine with the repo,
 * `pnpm --filter @builtiz/api restore-settle -- --backup-at <time> [--confirm]` does the same.
 *
 * It prints counts only, never an address or a post's words. Running it again is safe: once a restore is settled, a
 * second `--confirm` changes nothing and emails nobody. With `--confirm` or `--email` it needs SMTP_URL, MAIL_FROM and APP_URL (as
 * on the worker), and refuses without them, before changing anything: the email is how a person learns their posts
 * wait. Exit code 0 when done, 1 on wrong use, a missing setting, a failure, or an email that was not sent (run it
 * again with `--email`).
 */
const NAME = '[restore-settle]';
const utc = (at: Date): string => `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at)} UTC`;
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
const emailOnly = args.includes('--email');
const at = args.indexOf('--backup-at');
const value = at >= 0 ? args[at + 1] : undefined;
const known = new Set(['--confirm', '--email', '--backup-at', ...(value ? [value] : [])]);
// A time with no zone would be read in this machine's own: refused.
const backupAt = value && /(Z|[+-]\d{2}:\d{2})$/.test(value) ? new Date(value) : undefined;
if (args.some((arg) => !known.has(arg)) || (confirm && emailOnly) || !backupAt || !Number.isFinite(backupAt.getTime()) || backupAt.getTime() >= Date.now()) {
  console.error(`${NAME} Use --backup-at <time> with the time the backup was made, in the past and with its zone (2026-12-13T02:00:00Z). Add --confirm to settle, or --email to send the email again. Nothing was changed.`);
  process.exit(1);
}

const { SMTP_URL: smtpUrl, MAIL_FROM: mailFrom, APP_URL: appUrl } = process.env;
const mailReady = Boolean(smtpUrl && mailFrom && appUrl && /^https?:\/\/[^/]+$/.test(appUrl));
if ((confirm || emailOnly) && !mailReady) {
  console.error(`${NAME} SMTP_URL, MAIL_FROM and APP_URL (the web app's address, with no path) are not all set here, so nobody could be told that their posts wait. Nothing was changed. Run it on the worker's host, where they are set.`);
  process.exit(1);
}

const byNetwork = (counts: Record<string, number>) => {
  const parts = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([network, n]) => `${network} ${n}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
};
let pool: ReturnType<typeof createDb>['pool'] | undefined;
let queue: Awaited<ReturnType<typeof createQueue>> | undefined;
// Whether anything was written: said in the line of a failure, so nobody has to work it out from the lines above.
let settled = false;
try {
  const databaseUrl = process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL');
  const made = createDb(databaseUrl, 2, 'builtiz-restore-settle');
  const db = made.db;
  pool = made.pool;
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  // It queues the checks only, as the API queues jobs; the worker runs them.
  queue = await createQueue(connectionString, { role: 'api', ...(ssl ? { ssl } : {}), applicationName: 'builtiz-restore-settle-queue' });
  const email = async (accountIds: string[]) => {
    const { origin } = new URL(appUrl!);
    const result = await emailRestored(db, smtpMailer(smtpUrl!, mailFrom!, origin), origin, accountIds, backupAt);
    console.log(`${NAME} Emails sent: ${result.sent}. Not sent: ${result.failed}.`);
    if (result.failed > 0) {
      console.log(`${NAME} Some people were not told. Run it again with --email in place of --confirm: it emails everyone again, those already told too.`);
      process.exitCode = 1;
    }
  };
  if (emailOnly) {
    const accountIds = await restoredAccounts(db, backupAt);
    if (accountIds.length === 0) {
      console.error(`${NAME} No post is marked for a backup made at this time, so there is nobody to email. Check --backup-at, or run --confirm first. Nothing was changed.`);
      process.exitCode = 1;
    } else {
      await email(accountIds);
    }
  } else {
    const result = await settleRestore({ db, queue }, { backupAt, confirm });
    if (result.alreadySettled) {
      const marked = (await restoredAccounts(db, backupAt)).length;
      console.log(`${NAME} This copy was already settled, at ${utc(result.settledAt!)}: posts of ${marked} ${marked === 1 ? 'account' : 'accounts'} are marked. Nothing was changed and nobody was emailed.`);
      console.log(`${NAME} If the database was restored again after that time, --backup-at is too early and NOTHING IS SETTLED: give the time of the backup it was restored from, never an earlier one. If the first run's emails did not all go, run it with --email in place of --confirm.`);
    } else {
      console.log(`${NAME} ${confirm ? 'Sent' : 'To send'} to be checked on their network (due before now, being sent, or checking): ${byNetwork(result.checking)}.`);
      console.log(`${NAME} ${confirm ? 'Put' : 'To put'} on hold for "Post as planned" (all future social posts): ${byNetwork(result.held)}.`);
      console.log(`${NAME} Accounts ${confirm ? 'affected' : 'that would be emailed'}: ${result.accounts.length}.`);
      if (result.workerRanAt) console.log(`${NAME} Look: a worker last reported at ${utc(result.workerRanAt)}, after the backup's time. If --backup-at is right, a worker ran on this copy before it was settled, and a post it was sending at the backup may read Failed though it was posted: look at the posts failed since then.`);
      if (!confirm) {
        console.log(`${NAME} Dry run: nothing was changed and nobody was emailed. Stop the worker, then add --confirm to settle.`);
      } else {
        settled = true;
        await email(result.accounts);
      }
    }
  }
} catch (error) {
  if (error instanceof UnverifiedSettlement) {
    console.error(`${NAME} Cannot verify the previous settlement for this backup. Keep the copy isolated and workers stopped. Check the exact backup time and reconcile the records or use a fresh restore. Do not clear existing marks. Nothing was changed or emailed.`);
  } else if (error instanceof WorkerRunning) {
    console.error(`${NAME} The worker reported in the last 2 minutes, so it is running. Nothing was changed. Stop the worker (pausing posting is not enough), wait 2 minutes, and run this again.`);
  } else {
    const kind = error instanceof Error ? error.name : typeof error;
    console.error(`${NAME} Failed: ${kind}, code ${codeOf(error) ?? 'none'}. ${settled ? 'The posts were settled, but not everyone was emailed: run it again with --email in place of --confirm.' : confirm ? 'Run it again: it says whether the posts were settled.' : 'Nothing was changed.'}`);
  }
  process.exitCode = 1;
} finally {
  await queue?.stop().catch(() => undefined);
  await pool?.end();
}
