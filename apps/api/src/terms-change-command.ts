import { createDb } from '@builtiz/db';
import { callLimits } from './call-limit.js';
import { requireEnv } from './config.js';
import { codeOf } from './delete-account.js';
import { isHosted } from './hosted.js';
import { cappedMailer, emailCapsFromEnv, smtpMailer, toManyCaps, type EmailCaps } from './sign-in/mailer.js';
import { termsChangeEmail } from './terms-change-email.js';
import { sendTermsChange, TERMS_CHANGE_DAYS, TERMS_CHANGES, termsChangeState } from './terms-changes.js';

/**
 * Emails everyone with an account about a change to the terms or the privacy policy, at least 30 days before it
 * starts (docs/terms-changes.md). The change and its words are in `terms-changes.ts`.
 *
 *   node apps/api/dist/terms-change-command.js --change <name>             the email, and how many people it would go to
 *   node apps/api/dist/terms-change-command.js --change <name> --confirm   sends it
 *
 * It uses at most a quarter of the emails Builtiz may send in an hour and a day, then stops: run it again until it
 * says nobody is left. It sends nothing when the last person would hear less than 30 days ahead. It prints counts,
 * never an address. With `--confirm` it needs SMTP_URL, MAIL_FROM and APP_URL, as on the API. Exit code 0 when everyone
 * was sent it (or for the dry run), 1 on wrong use, a refusal or a failure, 2 when people are left for a later run.
 */
const NAME = '[terms-change]';
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
const at = args.indexOf('--change');
const name = at >= 0 ? args[at + 1] : undefined;
const change = name && Object.hasOwn(TERMS_CHANGES, name) ? TERMS_CHANGES[name] : undefined;
const known = new Set(['--confirm', '--change', ...(name ? [name] : [])]);
if (!name || !change || args.some((arg) => !known.has(arg))) {
  const names = Object.keys(TERMS_CHANGES);
  console.error(`${NAME} Use --change <name>, and add --confirm to send it. ${names.length > 0 ? `The changes are: ${names.join(', ')}.` : 'There is no change yet: add one to apps/api/src/terms-changes.ts.'} Nothing was sent.`);
  process.exit(1);
}

const { SMTP_URL: smtpUrl, MAIL_FROM: mailFrom, APP_URL: appUrl } = process.env;
if (confirm && !(smtpUrl && mailFrom && appUrl && /^https?:\/\/[^/]+$/.test(appUrl) && isHosted(appUrl))) {
  console.error(`${NAME} SMTP_URL, MAIL_FROM and APP_URL are not all set here as on app.builtiz.com. The email is about Builtiz's own terms, so only that copy sends it. Nothing was sent.`);
  process.exit(1);
}

const caps = capsHere();
if (Object.values(toManyCaps(caps)).some((most) => most < 1)) {
  console.error(`${NAME} A quarter of EMAIL_MAX_PER_HOUR or EMAIL_MAX_PER_DAY is less than one email, so none can be sent. Raise both to 4 or more. Nothing was sent.`);
  process.exit(1);
}

const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL'), 3, 'builtiz-terms-change');
let sent = 0;
try {
  const { perDay } = toManyCaps(caps);
  const state = await termsChangeState(db, name, change, perDay);
  console.log(`${NAME} "${name}" starts on ${change.startsOn}, in ${state.daysAhead} days. Already sent to ${state.sent}. Left: ${state.left}. Days that takes at ${perDay} a day: ${state.daysToSend}. Email never confirmed, so not sent: ${state.unconfirmed}.`);
  if (!state.inTime && state.left > 0) {
    console.error(`${NAME} The last person would hear less than ${TERMS_CHANGE_DAYS} days before it starts. Nothing was sent now. Move the start, in terms-changes.ts and on the page.${state.sent > 0 ? ` ${state.sent} people were already told the earlier day, which stays safe for them: the change starts later than they heard.` : ''}`);
    process.exitCode = 1;
  } else if (!confirm) {
    const email = termsChangeEmail({ ...change, to: 'person@example.com' });
    console.log(`${NAME} The email:\n\n${email.subject}\n\n${email.text}\n\n${NAME} Dry run: nothing was sent. Add --confirm to send it.`);
  } else {
    const mailer = cappedMailer(smtpMailer(smtpUrl!, mailFrom!, appUrl!), callLimits(db), caps, () => undefined);
    const result = await sendTermsChange(db, mailer, name, change);
    sent = result.sent;
    const { left } = await termsChangeState(db, name, change, perDay);
    console.log(`${NAME} Sent: ${result.sent}. Not taken by the mail service: ${result.failed}. Left: ${left}.`);
    if (left > 0) {
      const next =
        result.stopped === 'cap' ? 'Its emails for now are used up. Run this again in an hour, or tomorrow.'
        : result.failed > 0 ? 'Run this again once the mail service takes emails.'
        : 'Another change held those people for a moment, such as another run of this command. Run this again.';
      console.log(`${NAME} ${next}`);
      process.exitCode = result.failed > 0 && result.stopped !== 'cap' ? 1 : 2;
    }
  }
} catch (error) {
  // Only the error's kind and code: a failed query's message can carry an address.
  console.error(`${NAME} Failed: ${error instanceof Error ? error.name : typeof error}, code ${codeOf(error) ?? 'none'}. ${sent > 0 ? 'Some were sent: run it again, and it goes on where it stopped.' : 'Run it again: it says how many were sent.'}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}

/** The limits set here. One that is no number ends the command with its own sentence, which names the setting. */
function capsHere(): EmailCaps {
  try {
    return emailCapsFromEnv(process.env);
  } catch (error) {
    console.error(`${NAME} ${error instanceof Error ? error.message : 'An email limit is not a number.'} Nothing was sent.`);
    process.exit(1);
  }
}
