import { readFileSync } from 'node:fs';
import { createDb } from '@builtiz/db';
import { readBilling } from './billing/plans.js';
import { callLimitsOf } from './call-limit.js';
import { requireEnv } from './config.js';
import { readSignInConfig } from './sign-in/config.js';
import { cappedMailer, emailCapsFromEnv, recipientKey, smtpMailer } from './sign-in/mailer.js';
import { issuePrivateSignup, revokePrivateSignup } from './sign-in/private-signup.js';

/**
 * One private email invitation while registration stays closed. The recipient comes from standard input,
 * never a command line argument. Neither the address nor the link is printed.
 *
 *   pnpm --filter @builtiz/api private-signup --issue     reads the approved address and sends its link
 *   pnpm --filter @builtiz/api private-signup --revoke    withdraws the pending link
 */
const args = process.argv.slice(2).filter((arg) => arg !== '--');
if (args.length !== 1 || !['--issue', '--revoke'].includes(args[0]!)) {
  console.error('[private-signup] Use --issue with one recipient on standard input, or --revoke. Nothing was changed.');
  process.exit(1);
}

const messages = {
  disabled: 'The invitation switch is off. Nothing was sent.',
  unready: 'The Free plan and its publishing worker must be ready. Nothing was sent.',
  invalid_email: 'Supply one valid email address on standard input. Nothing was sent.',
  existing_account: 'That email already has an account here. Nothing was sent.',
  waiting: 'An invitation is still waiting. Revoke it before creating another. Nothing was sent.',
  spent: 'This copy has already admitted its invited tester. Nothing was sent.',
  sent: 'The invitation was accepted by the mail service. It works once for 24 hours.',
} as const;

async function main(): Promise<void> {
  const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL'), 3, 'builtiz-private-signup');
  try {
    if (args[0] === '--revoke') {
      await revokePrivateSignup(db);
      console.log('[private-signup] Any unused invitation was withdrawn. Already-created accounts were left alone.');
      return;
    }
    const config = readSignInConfig(process.env);
    if (!config.privateSignup || !config.mail) {
      console.error('[private-signup] ' + messages.disabled);
      process.exitCode = 1;
      return;
    }
    const billingMode = readBilling(process.env)?.mode ?? 'off';
    const mailer = cappedMailer(
      smtpMailer(config.mail.smtpUrl, config.mail.from, config.appUrl),
      callLimitsOf(db),
      emailCapsFromEnv(process.env),
      () => undefined,
      console.error,
      (to, kind) => recipientKey(to, config.secret, kind),
    );
    const result = await issuePrivateSignup({ db, config, billingMode, mailer, email: readFileSync(0, 'utf8') });
    console.log('[private-signup] ' + messages[result]);
    if (result !== 'sent') process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch {
  // Provider and database errors may carry an address, password or connection string.
  console.error('[private-signup] The command could not confirm its result. If you tried to send an invitation, it may be waiting or already delivered. Check with its intended recipient before withdrawing it.');
  process.exitCode = 1;
}
