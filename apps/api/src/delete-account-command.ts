import { createDb } from '@builtiz/db';
import { requireEnv } from './config.js';
import { deleteAccount, deleteAgain, type Removed } from './delete-account.js';
import { loadNetworks } from './networks/networks.js';

/**
 * Deletes one person's account on their request, by hand, until in-app delete exists (docs/account-deletion.md).
 *
 *   pnpm --filter @builtiz/api delete-account -- --email <address>             what it would delete; changes nothing
 *   pnpm --filter @builtiz/api delete-account -- --email <address> --confirm   deletes it
 *   pnpm --filter @builtiz/api delete-account -- --again [--confirm]           after a restore: deletes again every
 *                                                                               account in deleted_accounts
 *
 * It prints counts by table, never an address or any content. Exit code 0 when done or nothing to do, 1 on
 * wrong use, 2 when a post of the account is being sent (run it again in a minute).
 */
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');
const again = args.includes('--again');
const emailAt = args.indexOf('--email');
const email = emailAt >= 0 ? args[emailAt + 1] : undefined;
const known = new Set(['--confirm', '--again', '--email', ...(email ? [email] : [])]);
const unknown = args.filter((arg) => !known.has(arg));

if (unknown.length > 0 || again === Boolean(email) || (emailAt >= 0 && (!email || email.startsWith('--')))) {
  console.error('[delete-account] Use --email <address> or --again, and add --confirm to delete. Nothing was deleted.');
  process.exit(1);
}

const show = (removed: Removed) => {
  const tables = Object.entries(removed).sort(([a], [b]) => a.localeCompare(b));
  if (tables.length === 0) console.log('[delete-account]   (no rows)');
  for (const [table, count] of tables) console.log(`[delete-account]   ${table}: ${count}`);
};

const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL ?? requireEnv('DATABASE_URL'), 2, 'builtiz-delete-account');
try {
  const networks = await loadNetworks(process.env);
  if (again) {
    const tally = await deleteAgain(db, networks, { confirm });
    console.log(`[delete-account] Deleted accounts that are back: ${tally.found}. Deleted again: ${tally.deleted}. Busy sending a post: ${tally.busy}.`);
    if (!confirm && tally.found > 0) console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete them.');
    if (tally.busy > 0) process.exitCode = 2;
  } else {
    const report = await deleteAccount(db, networks, email!, { confirm });
    if (report.kind === 'busy') {
      console.log('[delete-account] A post of this account is being sent right now. Nothing was deleted. Run this again in 1 minute.');
      process.exitCode = 2;
    } else if (report.kind === 'no_account') {
      console.log(`[delete-account] No account signs in with this address.${confirm ? ' Removed' : ' Would remove'}:`);
      show(report.removed);
      if (!confirm && Object.keys(report.removed).length > 0) console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete.');
    } else if (report.kind === 'would_delete') {
      console.log(`[delete-account] Would delete account ${report.accountId ?? '(none yet)'}, and end ${report.signIns} network sign-ins:`);
      show(report.removed);
      console.log('[delete-account] Dry run: nothing was deleted. Add --confirm to delete.');
    } else {
      console.log(`[delete-account] Deleted account ${report.accountId ?? '(none yet)'}. Networks asked to end a sign-in: ${report.signedOut}. Removed:`);
      show(report.removed);
    }
  }
} finally {
  await pool.end();
}
