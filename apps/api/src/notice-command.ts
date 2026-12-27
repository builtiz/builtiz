import { createDb } from '@builtiz/db';
import { callLimits } from './call-limit.js';
import { requireEnv } from './config.js';
import { codeOf } from './delete-account.js';
import { isHosted } from './hosted.js';
import { noticeEmail } from './notice-email.js';
import { NOTICE_DAYS, NOTICES, noticeState, sendNotice } from './notices.js';
import { canWaitPerDay, cappedMailer, emailCapsFromEnv, smtpMailer } from './sign-in/mailer.js';

/**
 * Emails everyone with an account about a change to the terms or the privacy policy, at least 30 days before it
 * starts (docs/notices.md). The notice's words are in `notices.ts`.
 *
 *   node apps/api/dist/notice-command.js --notice <name>             the email, and how many people it would go to
 *   node apps/api/dist/notice-command.js --notice <name> --confirm   sends it
 *
 * It uses at most half of the emails Builtiz may send in an hour and a day, then stops: run it again until it says
 * nobody is left. It sends nothing when the last person would hear less than 30 days ahead. It prints counts, never an
 * address. With `--confirm` it needs SMTP_URL, MAIL_FROM and APP_URL, as on the API. Exit code 0 when everyone was sent
 * it (or for the dry run), 1 on wrong use, a refusal or a failure, 2 when people are left for a later run.
 */
const NAME = '[notice]';
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
const at = args.indexOf('--notice');
const name = at >= 0 ? args[at + 1] : undefined;
const notice = name && Object.hasOwn(NOTICES, name) ? NOTICES[name] : undefined;
const known = new Set(['--confirm', '--notice', ...(name ? [name] : [])]);
if (!name || !notice || args.some((arg) => !known.has(arg))) {
  const names = Object.keys(NOTICES);
  console.error(`${NAME} Use --notice <name>, and add --confirm to send it. ${names.length > 0 ? `The notices are: ${names.join(', ')}.` : 'There is no notice yet: add one to apps/api/src/notices.ts.'} Nothing was sent.`);
  process.exit(1);
}

const { SMTP_URL: smtpUrl, MAIL_FROM: mailFrom, APP_URL: appUrl } = process.env;
if (confirm && !(smtpUrl && mailFrom && appUrl && /^https?:\/\/[^/]+$/.test(appUrl) && isHosted(appUrl))) {
  console.error(`${NAME} SMTP_URL, MAIL_FROM and APP_URL are not all set here as on app.builtiz.com. The email is about Builtiz's own terms, so only that copy sends it. Nothing was sent.`);
  process.exit(1);
}

const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL'), 3, 'builtiz-notice');
let sent = 0;
try {
  const caps = emailCapsFromEnv(process.env);
  const perDay = canWaitPerDay(caps);
  const state = await noticeState(db, name, notice, perDay);
  console.log(`${NAME} "${name}" starts on ${notice.startsOn}, in ${state.daysAhead} days. Already sent to ${state.sent}. Left: ${state.left}. Days that takes at ${perDay} a day: ${state.daysToSend}. Email never confirmed, so not sent: ${state.unconfirmed}.`);
  if (!state.inTime && state.left > 0) {
    console.error(`${NAME} The last person would hear less than ${NOTICE_DAYS} days before it starts. Nothing was sent. Move the start in notices.ts and on the page.`);
    process.exitCode = 1;
  } else if (!confirm) {
    const email = noticeEmail({ ...notice, to: 'person@example.com' });
    console.log(`${NAME} The email:\n\n${email.subject}\n\n${email.text}\n\n${NAME} Dry run: nothing was sent. Add --confirm to send it.`);
  } else {
    const mailer = cappedMailer(smtpMailer(smtpUrl!, mailFrom!, appUrl!), callLimits(db), caps, () => undefined);
    const result = await sendNotice(db, mailer, name, notice);
    sent = result.sent;
    const left = (await noticeState(db, name, notice, perDay)).left;
    console.log(`${NAME} Sent: ${result.sent}. Not taken by the mail service: ${result.failed}. Left: ${left}.`);
    if (left > 0) {
      console.log(`${NAME} ${result.stopped === 'cap' ? 'The emails that can wait are used up for now. Run this again in an hour, or tomorrow.' : 'Run this again once the mail service takes emails.'}`);
      process.exitCode = result.stopped === 'cap' ? 2 : 1;
    }
  }
} catch (error) {
  // Only the error's kind and code: a failed query's message can carry an address.
  console.error(`${NAME} Failed: ${error instanceof Error ? error.name : typeof error}, code ${codeOf(error) ?? 'none'}. ${sent > 0 ? 'Some were sent: run it again, and it goes on where it stopped.' : 'Run it again: it says how many were sent.'}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
