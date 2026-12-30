import { deleterFromEnv } from '@builtiz/analytics';
import { createDb } from '@builtiz/db';
import { emailAccountDeleted } from './account-deleted-email.js';
import { requireEnv } from './config.js';
import { BILLING_SETTINGS, codeOf, confirmDeletionRequest, deleteAccount, deleteAgain, deleteAnalytics, planNotEnded, storageForDeletion, storedEmail, type AnalyticsDeletion, type Removed } from './delete-account.js';
import { loadBillingProvider } from './billing/paddle.js';
import { isHosted } from './hosted.js';
import { loadNetworks } from './networks/networks.js';
import { privateMailResult, smtpMailer } from './sign-in/mailer.js';

/**
 * Deletes one person's account on their request, by hand, until in-app delete exists (docs/account-deletion.md).
 *
 *   pnpm --filter @builtiz/api delete-account -- --email <address>             what it would delete; changes nothing
 *   pnpm --filter @builtiz/api delete-account -- --email <address> --confirm   deletes it
 *   pnpm --filter @builtiz/api delete-account -- --again [--confirm]           after a restore: deletes again every
 *                                                                               account in deleted_accounts
 *   pnpm --filter @builtiz/api delete-account -- --analytics [--confirm]       asks PostHog again for every deleted
 *                                                                               account it has not accepted, or
 *                                                                               accepted within the last week
 *
 * With `--email … --confirm` it then emails the person that it is done, where SMTP_URL, MAIL_FROM and APP_URL are set
 * (the API's host). `--again` emails nobody: they were told the first time.
 *
 * It prints counts by table, never an address or any content. Exit code 0 when done or nothing to do, 1 on
 * wrong use, a refusal, an email the mail service did not take or a deletion PostHog did not accept, 2 when a post of the account is being sent (run it
 * again in a minute).
 */
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
const again = args.includes('--again');
const analyticsOnly = args.includes('--analytics');
const emailAt = args.indexOf('--email');
const email = emailAt >= 0 ? args[emailAt + 1] : undefined;
const known = new Set(['--confirm', '--again', '--analytics', '--email', ...(email ? [email] : [])]);
const unknown = args.filter((arg) => !known.has(arg));

if (unknown.length > 0 || [again, analyticsOnly, Boolean(email)].filter(Boolean).length !== 1 || (emailAt >= 0 && (!email || email.startsWith('--')))) {
  console.error('[delete-account] Use --email <address>, --again or --analytics, and add --confirm to delete. Nothing was deleted.');
  process.exit(1);
}

const show = (removed: Removed) => {
  const tables = Object.entries(removed).sort(([a], [b]) => a.localeCompare(b));
  if (tables.length === 0) console.log('[delete-account]   (no rows)');
  for (const [table, count] of tables) console.log(`[delete-account]   ${table}: ${count}`);
};

const analytics = deleterFromEnv(process.env);
/** Says what happened at PostHog, and sets the exit code when it did not accept a deletion. */
const showAnalytics = (result: AnalyticsDeletion) => {
  if (result.kind === 'off') {
    console.log('[delete-account] PostHog: not set up here (no POSTHOG_KEY), so nothing was asked of it.');
  } else if (result.kind === 'would_delete') {
    console.log(
      `[delete-account] PostHog: would ask about ${result.waiting} deleted accounts it has not accepted, again about ${result.again} it accepted this week, and about ${result.off} accounts turned off in "Share how I use Builtiz" that wait for its yes or got it this week. Dry run: nothing was asked of it.`,
    );
  } else if (result.kind === 'failed') {
    console.log(`[delete-account] PostHog: nothing was asked (${result.failure}). Run --analytics --confirm again.`);
    process.exitCode = 1;
  } else if (result.kind === 'done') {
    const waited = result.waitedMs > 0 ? `, after waiting ${Math.round(result.waitedMs / 1000)} seconds for events still on their way` : '';
    const asked = result.waiting + result.again;
    if (asked + result.off === 0) console.log('[delete-account] PostHog: no account waits for it.');
    if (asked > 0) console.log(`[delete-account] PostHog: deleted for ${result.deleted} of ${asked} deleted accounts${result.again > 0 ? ` (${result.again} asked again)` : ''}${waited}.`);
    if (result.off > 0) console.log(`[delete-account] PostHog: deleted for ${result.offDeleted} of ${result.off} accounts turned off in "Share how I use Builtiz".`);
    if (result.failed > 0) {
      console.log(`[delete-account] PostHog: not deleted for ${result.failed} (${result.failure}). Run --analytics --confirm again later.`);
      process.exitCode = 1;
    }
  }
};

const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL'), 2, 'builtiz-delete-account');
async function runCommand() {
  const request = email && confirm ? await confirmDeletionRequest(db, email) : undefined;
  if (request?.kind === 'target' && request.person?.account_id) {
    console.log('[delete-account] Publishing is paused for this account. Any send already started must be settled before deletion.');
  }
  if (request && request.kind !== 'target') {
    if (request.kind === 'busy') console.log('[delete-account] The account is busy. The deletion request could not be recorded. Run again in 1 minute.');
    else if (request.kind === 'shared') console.log('[delete-account] More than one person shares this account. Ask the founder what to do.');
    else console.log('[delete-account] More than one person signs in with this address in different capitals. Find the right one with the founder.');
    process.exitCode = request.kind === 'busy' ? 2 : 1;
    return;
  }
  if (analytics.kind === 'missing') {
    console.error(
      `[delete-account] POSTHOG_KEY is set here, but ${analytics.names.join(' and ')} ${analytics.names.length > 1 ? 'are' : 'is'} not, so what PostHog holds could not be deleted. Nothing was deleted. Run it on the API's host, where they are set.`,
    );
    process.exitCode = 1;
    return;
  }
  // Read storage configuration only after the named confirmed request is recorded.
  const storage = analyticsOnly ? null : storageForDeletion(process.env);
  if (storage && 'missing' in storage) {
    console.error(`[delete-account] Storage is half set up here: ${storage.missing.join(', ')} ${storage.missing.length > 1 ? 'are' : 'is'} not set. Nothing was deleted. Run it on the API's host, or set ${storage.missing.length > 1 ? 'them' : 'it'}.`);
    process.exitCode = 1;
    return;
  }
  if (analyticsOnly) {
    const result = await deleteAnalytics(db, analytics, { confirm });
    showAnalytics(result);
    // Asked for PostHog in a shell that cannot reach it: the work is not done.
    if (result.kind === 'off') process.exitCode = 1;
  } else if (again) {
    const networks = await loadNetworks(process.env);
    const billing = loadBillingProvider(process.env, networks.billing?.mode)?.provider;
    const tally = await deleteAgain(db, networks, { confirm, analytics, billing, storage });
    console.log(
      `[delete-account] Deleted accounts that are back: ${tally.found}. Deleted again: ${tally.deleted}. Busy, run again: ${tally.busy}. Refused (no TOKEN_KEYS): ${tally.noTokenKeys}. Refused (PostHog keys missing): ${tally.noAnalyticsKeys}. Plan not ended at the provider: ${tally.planNotEnded}. Refused (video upload open, no storage here): ${tally.noStorage}. Refused (other): ${tally.refused}. Failed: ${tally.failed}.`,
    );
    if (tally.planNotEnded > 0) {
      console.log(`[delete-account] An account with billing is deleted after its checkout and plan are resolved at Paddle. Run this on the API's host (or with ${BILLING_SETTINGS()} set here as they are there). Check an unresolved transaction in Paddle, then run it again.`);
    }
    if (!confirm && tally.found > 0) console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete them.');
    if (tally.noStorage > 0) console.log('[delete-account] An account with a video upload still open in storage is deleted only where storage is set up (STORAGE_*): run it on the API\'s host.');
    if (tally.noTokenKeys > 0 || tally.noAnalyticsKeys > 0 || tally.planNotEnded > 0 || tally.noStorage > 0 || tally.refused > 0 || tally.failed > 0) process.exitCode = 1;
    else if (tally.busy > 0) process.exitCode = 2;
    if (confirm && tally.deleted > 0) {
      console.log('[delete-account] Now asking PostHog to delete what the accounts sent since the backup.');
      showAnalytics(await deleteAnalytics(db, analytics, { confirm }));
    }
  } else {
    const networks = await loadNetworks(process.env);
    // BILLING on: the account's plan is ended at the provider before anything is deleted (PADDLE_API_KEY needed here).
    const billing = loadBillingProvider(process.env, networks.billing?.mode)?.provider;
    // Storage set up: the account's video uploads still open in storage are stopped before anything is deleted.
    const report = await deleteAccount(db, networks, email!, { confirm, analytics, billing, storage }, request);
    if (report.kind === 'busy') {
      console.log('[delete-account] A post of this account is still being sent or checked, or another change holds its rows. Nothing was deleted. Verify any uncertain delivery and run this again.');
      process.exitCode = 2;
    } else if (report.kind === 'ambiguous') {
      console.log('[delete-account] More than one person signs in with this address in different capitals. Nothing was deleted. Find the right one with the founder.');
      process.exitCode = 1;
    } else if (report.kind === 'shared') {
      console.log(`[delete-account] Account ${report.accountId} has more than one person. Nothing was deleted. Ask the founder what to do.`);
      process.exitCode = 1;
    } else if (report.kind === 'no_keys') {
      console.log('[delete-account] This account has network sign-ins, and TOKEN_KEYS is not set here, so they could not be ended. Nothing was deleted. Run it where TOKEN_KEYS is set (the API host).');
      process.exitCode = 1;
    } else if (report.kind === 'no_storage') {
      console.log('[delete-account] This account has a video upload still open in storage, and storage is not set up here (STORAGE_*), so it could not be stopped. Nothing was deleted. Run it where storage is set up (the API host).');
      process.exitCode = 1;
    } else if (report.kind === 'plan_not_ended') {
      console.log(planNotEnded(report));
      process.exitCode = 1;
    } else if (report.kind === 'no_analytics_keys') {
      // Checked above already; kept so a direct caller is refused the same way.
      console.log(`[delete-account] ${report.names.join(' and ')} ${report.names.length > 1 ? 'are' : 'is'} not set here. Nothing was deleted.`);
      process.exitCode = 1;
    } else if (report.kind === 'no_account') {
      console.log(`[delete-account] No account signs in with this address.${confirm ? ' Removed' : ' Would remove'}:`);
      show(report.removed);
      if (!confirm && Object.keys(report.removed).length > 0) console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete.');
    } else if (report.kind === 'would_delete') {
      console.log(`[delete-account] Would delete account ${report.accountId ?? '(none yet)'}, and end ${report.signIns} network sign-ins:`);
      show(report.removed);
      if (report.accountId && analytics.kind === 'on') console.log('[delete-account] Would then ask PostHog to delete what it holds for the account.');
      console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete.');
    } else {
      console.log(`[delete-account] Deleted account ${report.accountId ?? '(none yet)'}. Network sign-ins ended at their network: ${report.signedOut} of ${report.signIns}. Removed:`);
      show(report.removed);
      const { SMTP_URL: smtpUrl, MAIL_FROM: mailFrom, APP_URL: appUrl } = process.env;
      const mailReady = smtpUrl && mailFrom && appUrl && /^https?:\/\/[^/]+$/.test(appUrl);
      let hosted = false;
      // The account is gone by now: whatever goes wrong with the email, PostHog is still asked below.
      const told =
        mailReady &&
        (await privateMailResult('accountDeleted', () => false, async () => {
          hosted = isHosted(appUrl);
          return emailAccountDeleted(smtpMailer(smtpUrl, mailFrom, appUrl), { to: storedEmail(email!), hosted, networks: (report.removed.social_accounts ?? 0) > 0 });
        }));
      console.log(
        told
          ? '[delete-account] Emailed the person that it is done.'
          : `[delete-account] The person was NOT emailed${mailReady ? '' : ' (SMTP_URL, MAIL_FROM and APP_URL are not all set here)'}. Reply to them by hand (docs/account-deletion.md, "Reply").`,
      );
      if (mailReady && !told) process.exitCode = 1;
      // The hosted copy's email links to the steps for every network.
      if (report.signedOut < report.signIns && !(told && hosted)) console.log('[delete-account] A network did not end every sign-in: tell the person where to remove Builtiz on that network (docs/account-deletion.md).');
      if (report.accountId) {
        if (analytics.kind === 'on') console.log('[delete-account] Waiting for events still on their way, then asking PostHog to delete what it holds for the account (about a minute).');
        showAnalytics(await deleteAnalytics(db, analytics, { confirm: true, accountIds: [report.accountId] }));
      }
    }
  }
}

try {
  await runCommand();
} catch (error) {
  // Only the error's kind and code: a failed query's message and detail can carry its values, and an address must
  // never be printed.
  const kind = error instanceof Error ? error.name : typeof error;
  console.error(`[delete-account] Failed: ${kind}, code ${codeOf(error) ?? 'none'}. Nothing was deleted unless it says "Deleted" above.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
