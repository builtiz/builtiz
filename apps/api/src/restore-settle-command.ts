import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { codeOf } from './delete-account.js';
import { emailRestored, restoredAccounts, settleRestore } from './restore-settle.js';
import { smtpMailer } from './sign-in/mailer.js';

/**
 * The settle step of a restore from a backup, run by hand once on the restored copy, with PUBLISHING_PAUSED=true on the
 * worker and before the worker starts (docs/backup-and-restore.md, "A real restore"; `settleRestore`).
 *
 *   node apps/api/dist/restore-settle-command.js --backup-at <time>             what it would do; changes nothing
 *   node apps/api/dist/restore-settle-command.js --backup-at <time> --confirm   settles, then emails each affected person
 *   node apps/api/dist/restore-settle-command.js --backup-at <time> --email     only sends the email again, to everyone
 *                                                                               with a post this restore marked
 *
 * `<time>` is when the backup was made, with its zone: 2026-12-13T02:00:00Z. On a machine with the repo,
 * `pnpm --filter @builtiz/api restore-settle -- --backup-at <time> [--confirm]` does the same.
 *
 * It prints counts only, never an address or a post's words. Running it again is safe: a post it marked is skipped,
 * and nobody is emailed twice by `--confirm`. With `--confirm` or `--email` it needs SMTP_URL, MAIL_FROM and APP_URL (as
 * on the worker), and refuses without them, before changing anything: the email is how a person learns their posts
 * wait. Exit code 0 when done, 1 on wrong use, a missing setting, a failure, or an email that was not sent (run it
 * again with `--email`).
 */
const NAME = '[restore-settle]';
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

const databaseUrl = process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL');
const { db, pool } = createDb(databaseUrl, 2, 'builtiz-restore-settle');
const { connectionString, ssl } = connectionSettings(databaseUrl);
// It queues the checks only, as the API queues jobs; the worker runs them.
const queue = await createQueue(connectionString, { role: 'api', ...(ssl ? { ssl } : {}), applicationName: 'builtiz-restore-settle-queue' });
const byNetwork = (counts: Record<string, number>) => {
  const parts = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([network, n]) => `${network} ${n}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
};
const email = async (accountIds: string[]) => {
  if (accountIds.length === 0) return console.log(`${NAME} Nobody to email.`);
  const result = await emailRestored(db, smtpMailer(smtpUrl!, mailFrom!), new URL(appUrl!).origin, accountIds, backupAt);
  console.log(`${NAME} Emails sent: ${result.sent}. Not sent: ${result.failed}.`);
  if (result.failed > 0) {
    console.log(`${NAME} Some people were not told. Run it again with --email in place of --confirm.`);
    process.exitCode = 1;
  }
};
try {
  if (emailOnly) {
    await email(await restoredAccounts(db, backupAt));
  } else {
    if (process.env.PUBLISHING_PAUSED !== 'true') console.log(`${NAME} PUBLISHING_PAUSED is not "true" here. This command cannot see the worker: make sure the worker has it set, or is stopped, before you add --confirm.`);
    const result = await settleRestore({ db, queue }, { backupAt, confirm });
    console.log(`${NAME} ${confirm ? 'Sent' : 'To send'} to be checked on their network (due before now, being sent, or checking): ${byNetwork(result.checking)}.`);
    console.log(`${NAME} ${confirm ? 'Put' : 'To put'} on hold for "Post as planned" (due in the next 24 hours): ${byNetwork(result.held)}.`);
    console.log(`${NAME} Accounts ${confirm ? 'affected' : 'that would be emailed'}: ${result.accounts.length}.`);
    if (!confirm) console.log(`${NAME} Dry run: nothing was changed and nobody was emailed. Add --confirm to settle.`);
    else await email(result.accounts);
  }
} catch (error) {
  const kind = error instanceof Error ? error.name : typeof error;
  console.error(`${NAME} Failed: ${kind}, code ${codeOf(error) ?? 'none'}. Nothing was changed unless a line above says "Sent" or "Put".`);
  process.exitCode = 1;
} finally {
  await queue.stop();
  await pool.end();
}
