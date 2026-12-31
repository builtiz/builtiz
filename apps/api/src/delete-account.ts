import { DELETE_BATCH, IN_FLIGHT_MS, type DeleterSetup, type PersonDeleter } from '@builtiz/analytics';
import { checkoutTransactions, inTransaction, sandboxCheckouts, socialAccounts, socialAccountSecrets, subscriptions, type Database, type SocialAccountRow, type TxDatabase } from '@builtiz/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { endedCheckout, lockPlan } from './billing/plans.js';
import { ProviderError, type BillingProvider, type ProviderEnv, type SandboxCheckoutProvider } from './billing/provider.js';
import { LATE_SUCCESS_MINUTES } from './late-success.js';
import { uploadKey } from './media/media.js';
import { readStorageConfig, createStorage, type Storage } from './media/storage.js';
import { signOutAtNetwork, type Networks } from './networks/social-accounts.js';

/**
 * Deleting a whole account on a person's request (the 19 Nov hard delete; the clocks decided 25 Nov: what came
 * from a network within 24 hours, the rest within 7 days). Until in-app delete exists, `pnpm delete-account` runs
 * this by hand on each emailed request (docs/account-deletion.md).
 *
 * A confirmed solo account is marked with deletion_requested_at in its own committed transaction before any
 * billing or other deletion blockers. Claims and arms take a conflicting account row lock. No worker may start
 * a new send after the mark. Already armed sends can finish and be reconciled before deletion.
 *
 * Then the deletion transaction, in this order:
 * 0. The person's row, then the account's row, are locked: a post, draft or social account added now waits, then
 *    goes too. An address two people share in different capitals, or an account two people share, is refused.
 * 1. The account's posts are locked. A post the worker is sending or whose outcome is uncertain stops it: nothing is deleted and
 *    the command says to run it again, so a post is never deleted under a send. A claim the worker starts later
 *    waits on the lock, then finds no row, so nothing posts after the command says it is done.
 * 2. The stored network sign-ins are read and locked (a refresh in progress is waited for). Without
 *    `TOKEN_KEYS` they could not be ended at the network, so the command refuses, in the dry run too. Then every
 *    row is deleted: the account and what hangs on it (drafts,
 *    posts, social accounts and their sign-ins, saved choices, post templates, sign-in starts), its people with their devices,
 *    sign-in methods and waiting links, and the address on the launch list.
 * 3. The account's id and the time go in `deleted_accounts`, so a restore from an older backup deletes it again.
 * 4. Its video uploads in parts still open in storage are stopped, so the parts already sent go now, not after
 *    storage's own 7 days: read under the account's lock, stopped last before the commit, only when deleting. A
 *    storage fault stops everything, and the command is run again. Without the storage set up here (`no_storage`),
 *    an account with an open upload is refused, in the dry run too.
 * After the commit each network is asked to end its sign-in, as Disconnect does. Its answer changes nothing.
 * Then `deleteAnalytics` deletes what PostHog holds for the account (the command calls it): it waits until an event
 * sent before the commit has normally reached PostHog, then asks PostHog, and records PostHog's yes in
 * `deleted_accounts.analytics_deleted_at`. Where `POSTHOG_KEY` is set without the personal key that deletes there,
 * the command refuses before deleting anything, in the dry run too.
 * A lock held past the transaction's lock timeout, or a deadlock, answers `busy`: nothing was deleted.
 *
 * Without `confirm` the same row selection runs, counts, and is rolled back. Provider calls and the final
 * billing check run only with confirmation. The report counts rows by table and never names the person.
 */

/** Rows removed, by table. */
export type Removed = Record<string, number>;

export type DeletionReport =
  /** Deleted. `signedOut` of `signIns` network sign-ins were ended at their network; the rest need the person's hand there. */
  | { kind: 'deleted'; accountId: string | null; removed: Removed; signIns: number; signedOut: number }
  /** The dry run: what `confirm` would remove. Nothing changed. */
  | { kind: 'would_delete'; accountId: string | null; removed: Removed; signIns: number }
  /** No person signs in with this address. `removed` holds the launch list's row when there was one. */
  | { kind: 'no_account'; removed: Removed }
  /** A post of this account is being sent right now, or another change held its rows too long. Nothing was deleted. */
  | { kind: 'busy'; accountId: string | null }
  /** The account has more than one person: one person's request does not delete the others' account. Nothing was deleted. */
  | { kind: 'shared'; accountId: string }
  /** More than one person signs in with this address in different capitals: nothing is deleted on a guess. */
  | { kind: 'ambiguous' }
  /** The account has network sign-ins, and `TOKEN_KEYS` is not set here, so they could not be ended. Nothing was deleted. */
  | { kind: 'no_keys'; accountId: string | null }
  /** The account has a video upload still open in storage, and storage is not set up here to stop it. Nothing was deleted. */
  | { kind: 'no_storage'; accountId: string | null }
  /** `POSTHOG_KEY` is set here without what deletes at PostHog (`names`), so the account's analytics could not be deleted. Nothing was deleted. */
  | { kind: 'no_analytics_keys'; names: string[] }
  /**
   * An obligation could not be ended first. Nothing was deleted. `billing_off`: the provider of the plan's world is
   * unavailable here. `failed`: cancellation was not verified. `checkout_pending`: a checkout must be reconciled first.
   */
  | { kind: 'plan_not_ended'; accountId: string; reason: 'billing_off' | 'failed' | 'checkout_pending'; world: ProviderEnv };

/** What the deletion needs from analytics: how this process deletes at PostHog (`deleterFromEnv`). */
export interface DeletionOptions {
  confirm: boolean;
  analytics?: DeleterSetup;
  /** The payment provider of this world (BILLING on), which ends the account's plan before anything is deleted. */
  billing?: BillingProvider | undefined;
  /** The file storage, which stops the account's video uploads still open (`STORAGE_*`, `storageFromEnv`). */
  storage?: Storage | null | undefined;
}

type BillingBlock = Omit<Extract<DeletionReport, { kind: 'plan_not_ended' }>, 'kind' | 'accountId'>;
type PendingCheckout = typeof sandboxCheckouts.$inferSelect;
type BillingDb = Database | TxDatabase;

function plansFor(db: BillingDb, accountId: string) {
  return db.select({
    id: subscriptions.providerSubscriptionId,
    provider: subscriptions.provider,
    providerEnv: subscriptions.providerEnv,
    customerId: subscriptions.providerCustomerId,
    status: subscriptions.status,
  }).from(subscriptions).where(eq(subscriptions.accountId, accountId));
}

function checkoutsFor(db: BillingDb, accountId: string) {
  return db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, accountId));
}

const reservationKey = (row: PendingCheckout) =>
  JSON.stringify([row.providerEnv, row.providerTransactionId, row.plan, row.billingInterval, row.createdAt]);
const subscriptionKey = (row: Awaited<ReturnType<typeof plansFor>>[number]) =>
  JSON.stringify([row.provider, row.providerEnv, row.id, row.customerId]);

interface EndedBilling {
  accountId: string;
  subscriptions: Set<string>;
  checkouts: Set<string>;
}

function checkoutCancellation(provider: BillingProvider): (typeof provider & Pick<SandboxCheckoutProvider, 'cancelSandboxCheckout'>) | null {
  return 'cancelSandboxCheckout' in provider && typeof provider.cancelSandboxCheckout === 'function'
    ? provider as typeof provider & Pick<SandboxCheckoutProvider, 'cancelSandboxCheckout'>
    : null;
}

/**
 * Before deleting, close every known billing obligation with its own provider. The final transaction compares these
 * proofs against current rows. Provider calls never run under the account or plan lock.
 */
async function endBilling(db: Database, accountId: string, options: DeletionOptions): Promise<EndedBilling | BillingBlock> {
  const plans = await plansFor(db, accountId);
  const pending = await checkoutsFor(db, accountId);
  const provider = options.billing;
  const proof: EndedBilling = { accountId, subscriptions: new Set(), checkouts: new Set() };
  const paying = plans.filter((row) => row.status !== 'canceled');
  for (const row of paying) {
    if (!provider || row.provider !== provider.provider || row.providerEnv !== provider.env) {
      return { reason: 'billing_off', world: row.providerEnv };
    }
  }
  for (const row of pending) {
    if (!provider || provider.provider !== 'paddle' || provider.env !== row.providerEnv || !row.providerTransactionId) {
      return { reason: 'checkout_pending', world: row.providerEnv };
    }
  }
  const drafts: PendingCheckout[] = [];
  for (const row of pending) {
    // The checks above apply to every reservation, so an ambiguous checkout in another world blocks all provider I/O.
    const checkout = await inspectCheckoutForDeletion(db, provider!, accountId, row, row.providerTransactionId!, plans);
    if (checkout === 'unconfirmed') return { reason: 'checkout_pending', world: row.providerEnv };
    if (checkout === 'draft') drafts.push(row);
    else proof.checkouts.add(reservationKey(row));
  }
  if (drafts.length > 0) {
    // Check each subscription before closing a draft. An uncertain draft closure still blocks plan cancellation.
    for (const row of paying) {
      try {
        await readBoundSubscription(provider!, row);
      } catch {
        return { reason: 'failed', world: row.providerEnv };
      }
    }
    for (const row of drafts) {
      try {
        const result = await checkoutCancellation(provider!)?.cancelSandboxCheckout(row.providerTransactionId!, accountId, row.plan, row.billingInterval);
        if (result !== 'canceled') return { reason: 'checkout_pending', world: row.providerEnv };
      } catch {
        return { reason: 'checkout_pending', world: row.providerEnv };
      }
      proof.checkouts.add(reservationKey(row));
    }
  }
  for (const row of paying) {
    try {
      const current = await readBoundSubscription(provider!, row);
      const ended = current.status === 'canceled' ? current : await provider!.cancelNow(row.id).catch((error: unknown) => {
        // A missing cancellation endpoint does not prove that the subscription has stopped.
        if (error instanceof ProviderError && error.kind === 'not_found') return provider!.subscription(row.id);
        throw error;
      });
      if (ended.id !== row.id || ended.customerId !== row.customerId || ended.status !== 'canceled' || !ended.stoppedAt) {
        return { reason: 'failed', world: row.providerEnv };
      }
      const stoppedAt = ended.stoppedAt.toISOString();
      const scheduledEnd = ended.endsAt?.toISOString() ?? null;
      const [checked] = (await db.execute<{ effective: boolean }>(sql`
        select ${stoppedAt}::timestamptz <= statement_timestamp()
          and coalesce(${scheduledEnd}::timestamptz <= statement_timestamp(), true) as effective
      `)).rows;
      if (checked?.effective !== true) {
        return { reason: 'failed', world: row.providerEnv };
      }
    } catch {
      return { reason: 'failed', world: row.providerEnv };
    }
    proof.subscriptions.add(subscriptionKey(row));
  }
  return proof;
}

async function readBoundSubscription(provider: BillingProvider, row: Awaited<ReturnType<typeof plansFor>>[number]) {
  const current = await provider.subscription(row.id);
  if (current.id !== row.id || current.customerId !== row.customerId) {
    throw new ProviderError('refused', 'the subscription read does not match the account billing record');
  }
  return current;
}

async function inspectCheckoutForDeletion(
  db: Database, provider: BillingProvider, accountId: string, row: PendingCheckout, transactionId: string,
  plans: Awaited<ReturnType<typeof plansFor>>,
): Promise<'confirmed' | 'draft' | 'unconfirmed'> {
  const [owned] = await db.select({ transactionId: checkoutTransactions.providerTransactionId }).from(checkoutTransactions).where(and(
    eq(checkoutTransactions.accountId, accountId),
    eq(checkoutTransactions.provider, provider.provider),
    eq(checkoutTransactions.providerEnv, row.providerEnv),
    eq(checkoutTransactions.plan, row.plan),
    eq(checkoutTransactions.billingInterval, row.billingInterval),
    eq(checkoutTransactions.providerTransactionId, transactionId),
  ));
  if (!owned) return 'unconfirmed';
  try {
    const payment = await provider.completedCheckout(transactionId);
    if (payment === 'canceled') return 'confirmed';
    if (payment) {
      const sold = provider.priceOf(payment.priceId);
      if (!sold || sold.plan !== row.plan || sold.billingInterval !== row.billingInterval) return 'unconfirmed';
      // The worker owns first activation. Keep the ledger, and retry deletion after the verified binding exists.
      // When it does, the existing subscription is independently ended by endBilling before the final delete.
      const bound = plans.find((plan) => plan.provider === provider.provider && plan.providerEnv === row.providerEnv &&
        plan.id === payment.subscriptionId && plan.customerId === payment.customerId);
      if (!bound) return 'unconfirmed';
      if (bound.status === 'canceled' && (await endedCheckout(db, accountId, row.providerEnv, payment)).length === 0) {
        return 'unconfirmed';
      }
      return 'confirmed';
    }
    // Paddle can confirm cancellation of an abandoned draft only after rereading its terms and ownership.
    return checkoutCancellation(provider) ? 'draft' : 'unconfirmed';
  } catch {
    return 'unconfirmed';
  }
}

async function guardBillingDelete(tx: TxDatabase, accountId: string, proof: EndedBilling | undefined): Promise<DeletionReport | undefined> {
  // Checkout reserves and records its transaction under the same lock. The locked account row prevents any
  // first subscription insert and all checks precede the cascade. A reservation created in between is refused.
  await lockPlan(tx, accountId);
  const applicable = proof?.accountId === accountId ? proof : undefined;
  const open = (await checkoutsFor(tx, accountId)).find((row) => !applicable?.checkouts.has(reservationKey(row)));
  if (open) return { kind: 'plan_not_ended', accountId, reason: 'checkout_pending', world: open.providerEnv };
  const plan = (await plansFor(tx, accountId)).find((row) => row.status !== 'canceled' && !applicable?.subscriptions.has(subscriptionKey(row)));
  if (plan) return { kind: 'plan_not_ended', accountId, reason: 'failed', world: plan.providerEnv };
}

/** The settings billing reads (`readBilling`, `readPaddle`), named from the code. */
export const BILLING_SETTINGS = (world?: string) =>
  `${world ? `BILLING=${world}` : 'BILLING'}, X_POST_CAPS=on, ${world === 'live' ? 'SENTRY_DSN, ' : ''}PADDLE_API_KEY, PADDLE_WEBHOOK_SECRETS, PADDLE_PRICE_BUILDER_MONTH, PADDLE_PRICE_BUILDER_YEAR, PADDLE_PRICE_PRO_MONTH and PADDLE_PRICE_PRO_YEAR`;

/** Why a paying account was not deleted, and what to do: deletion has a legal deadline, so the line names each setting. */
export const planNotEnded = (report: Extract<DeletionReport, { kind: 'plan_not_ended' }>) =>
  report.reason === 'checkout_pending'
    ? `[delete-account] Account ${report.accountId} has a checkout on Paddle's ${report.world} that could not be closed safely. Nothing was deleted. Publishing remains paused. Match the transaction to the account and checkout record in the same environment. If the payment is unresolved, keep the reservation and reconcile it before retrying. Run the command where ${BILLING_SETTINGS(report.world)} are set.`
    : report.reason === 'billing_off'
    ? `[delete-account] Account ${report.accountId} pays for a plan on Paddle's ${report.world}, and billing is not set up here, so the plan could not be ended first. Nothing was deleted. Publishing remains paused. Run it on the API's host, or set ${BILLING_SETTINGS(report.world)} here as they are there.`
    : `[delete-account] Builtiz could not confirm that the plan for account ${report.accountId} ended in Paddle's ${report.world} environment. Nothing was deleted. Publishing remains paused. Verify that the subscription and customer match the Builtiz billing record. If either is missing or differs, stop and reconcile the records. If both match, check the current status before retrying.`;

/** The address as the sign-in library and the launch list store it. */
export function storedEmail(email: string): string {
  return email.trim().toLowerCase();
}

class DryRun extends Error {
  constructor(readonly report: DeletionReport) {
    super('dry run');
  }
}

type DeletionPerson = {
  id: string;
  account_id: string | null;
  members: number;
};

type DeletionTarget = { kind: 'target'; person: DeletionPerson | undefined };
type SelectionRefusal = Extract<DeletionReport, { kind: 'busy' | 'shared' | 'ambiguous' }>;
type DeletionSelection = DeletionTarget | SelectionRefusal;

async function lockedDeletionTarget(tx: TxDatabase, address: string): Promise<DeletionSelection> {
  const lookup = () => tx.execute<DeletionPerson>(sql`
    select u.id, m.account_id, (select count(*)::int from memberships o where o.account_id = m.account_id) as members
    from auth_users u left join memberships m on m.user_id = u.id where lower(u.email) = ${address} for update of u
  `);
  let people = (await lookup()).rows;
  if (people.length > 1) return { kind: 'ambiguous' };
  const first = people[0];
  if (first?.account_id) {
    // The lock also stops a concurrent membership insertion through its foreign key. Re-read after the wait.
    await tx.execute(sql`select id from accounts where id = ${first.account_id} for update`);
    people = (await lookup()).rows;
    if (people.length > 1) return { kind: 'ambiguous' };
    const now = people[0];
    if (first.id !== now?.id || first.account_id !== now.account_id) return { kind: 'busy', accountId: null };
  }
  const person = people[0];
  if (person?.account_id && person.members > 1) return { kind: 'shared', accountId: person.account_id };
  return { kind: 'target', person };
}

/** Commits the publishing hold separately so a later rollback or provider error cannot remove it. */
export async function confirmDeletionRequest(db: Database, email: string): Promise<DeletionSelection> {
  try {
    return await inTransaction(db, async ({ db: tx }) => {
      const target = await lockedDeletionTarget(tx, storedEmail(email));
      if (target.kind === 'target' && target.person?.account_id) {
        // The explicit FOR UPDATE lock above also conflicts with workers' FOR KEY SHARE claim/arm locks.
        await tx.execute(sql`
          update accounts set deletion_requested_at = coalesce(deletion_requested_at, clock_timestamp())
          where id = ${target.person.account_id}
        `);
      }
      return target;
    });
  } catch (error) {
    if (['55P03', '40P01'].includes(codeOf(error) ?? '')) return { kind: 'busy', accountId: null };
    throw error;
  }
}

/** Deletes the account a person signs in with by this address, or, with `confirm: false`, says what it would delete. */
export async function deleteAccount(db: Database, networks: Networks, email: string, options: DeletionOptions, request?: DeletionSelection): Promise<DeletionReport> {
  const address = storedEmail(email);
  const confirmed = options.confirm ? request ?? await confirmDeletionRequest(db, address) : undefined;
  if (confirmed && confirmed.kind !== 'target') return confirmed;
  if (options.analytics?.kind === 'missing') return { kind: 'no_analytics_keys', names: options.analytics.names };
  return run(db, networks, options.confirm, async (tx, guard) => {
    const selected = await lockedDeletionTarget(tx, address);
    if (selected.kind !== 'target') return selected;
    const person = selected.person;
    if (!person) {
      const removed: Removed = {};
      count(removed, 'early_access_signups', await tx.execute(sql`delete from early_access_signups where email = ${address}`));
      return { kind: 'no_account', removed };
    }
    // The address must still belong to the same person and account confirmed before provider I/O.
    if (confirmed && (confirmed.person?.id !== person.id || confirmed.person.account_id !== person.account_id ||
      (person.account_id && (await tx.execute(sql`select id from accounts where id = ${person.account_id} and deletion_requested_at is not null`)).rows.length === 0))) {
      return { kind: 'busy', accountId: null };
    }
    return deleteRows(tx, person.account_id, [person.id], address, guard);
  }, options, async () => {
    const rows = await db.execute(
      sql`select 1 from memberships m join auth_users u on u.id = m.user_id
        where lower(u.email) = ${address}
        and (exists (select 1 from subscriptions s where s.account_id = m.account_id and s.status <> 'canceled')
          or exists (select 1 from sandbox_checkouts c where c.account_id = m.account_id))
        limit 1`,
    );
    return rows.rows.length > 0;
  });
}

/**
 * What `--again` did: accounts a restore brought back, deleted again, busy, refused for want of `TOKEN_KEYS` or of the
 * keys that delete at PostHog, refused for another reason (shared), and failed.
 */
export interface AgainTally {
  found: number;
  deleted: number;
  busy: number;
  noTokenKeys: number;
  noAnalyticsKeys: number;
  /** Accounts that pay for a plan the provider could not end first. */
  planNotEnded: number;
  /** Accounts with a video upload still open in storage, where storage is not set up. */
  noStorage: number;
  refused: number;
  failed: number;
}

/**
 * After a restore: deletes again every account in `deleted_accounts` that the backup brought back, with its people.
 * Safe to run any number of times.
 */
export async function deleteAgain(db: Database, networks: Networks, options: DeletionOptions): Promise<AgainTally> {
  const back = await db.execute<{ account_id: string }>(sql`select d.account_id from deleted_accounts d join accounts a on a.id = d.account_id order by d.deleted_at`);
  const tally: AgainTally = { found: back.rows.length, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 };
  // Without the key that deletes at PostHog, what the restored accounts sent since the backup could not be deleted there.
  if (options.analytics?.kind === 'missing') return { ...tally, noAnalyticsKeys: tally.found };
  for (const { account_id: accountId } of back.rows) {
    if (options.confirm) {
      try {
        await inTransaction(db, async ({ db: tx }) => {
          await tx.execute(sql`select id from accounts where id = ${accountId} for update`);
          await tx.execute(sql`update accounts set deletion_requested_at = coalesce(deletion_requested_at, clock_timestamp()) where id = ${accountId}`);
        });
      } catch {
        tally.failed += 1;
        continue;
      }
    }
    // One account at a time, each in its own transaction: a failure on one never hides what was done to the others.
    const report = await run(db, networks, options.confirm, async (tx, guard) => {
      const members = await tx.execute<{ user_id: string; email: string }>(
        sql`select m.user_id, u.email from memberships m join auth_users u on u.id = m.user_id where m.account_id = ${accountId}`,
      );
      return deleteRows(
        tx,
        accountId,
        members.rows.map((row) => row.user_id),
        members.rows.map((row) => row.email),
        guard,
        true,
      );
    }, options, async () => (await db.execute(sql`select 1 where
      exists (select 1 from subscriptions where account_id = ${accountId} and status <> 'canceled')
      or exists (select 1 from sandbox_checkouts where account_id = ${accountId})`)).rows.length > 0).catch(() => {
      // The restored row stays for the next run. Its identifier and the error's words stay out of process logs.
      console.error('[delete-account] a restored account could not be deleted; it is left for the next run.');
      return undefined;
    });
    if (!report) tally.failed += 1;
    else if (report.kind === 'deleted') tally.deleted += 1;
    else if (report.kind === 'busy') tally.busy += 1;
    else if (report.kind === 'no_keys') tally.noTokenKeys += 1;
    else if (report.kind === 'no_analytics_keys') tally.noAnalyticsKeys += 1;
    else if (report.kind === 'plan_not_ended') tally.planNotEnded += 1;
    else if (report.kind === 'no_storage') tally.noStorage += 1;
    else if (report.kind !== 'would_delete') tally.refused += 1;
  }
  return tally;
}

/** Ends the first, look-only run of a deletion's body: its report says whose account it is. */
class NamedOnly extends Error {
  constructor(readonly report: DeletionReport) {
    super('named only');
  }
}

interface Plan {
  report: DeletionReport;
  /** Sign-ins to end at their networks once the deletion is committed. */
  signIns: { row: SocialAccountRow; stored: string }[];
  /** Video uploads in parts still open in storage, stopped before the deletion is committed. */
  openParts?: { id: string; uploadId: string }[];
}

type BillingGuard = (tx: TxDatabase, accountId: string) => Promise<DeletionReport | undefined>;

async function run(
  db: Database,
  networks: Networks,
  confirm: boolean,
  body: (tx: TxDatabase, guard?: BillingGuard) => Promise<DeletionReport | Plan>,
  options: DeletionOptions = { confirm },
  /** Whether the account has billing work that may need to be ended before deleting. */
  paying: () => Promise<boolean> = async () => false,
): Promise<DeletionReport> {
  // The plan ends first, outside the deletion's transaction (it is a call to the provider), and only when the
  // deletion would go through: the same body runs once to look, and is rolled back. Anything else it answers (busy, a
  // shared account, no TOKEN_KEYS) is the answer, with the plan left alone; an error there is too. A plan that could
  // not be ended stops everything.
  let proof: EndedBilling | undefined;
  if (confirm && (await paying())) {
    let looked: DeletionReport;
    try {
      looked = await inTransaction(db, async ({ db: tx }) => {
        const result = await body(tx);
        const planned = 'report' in result ? result : { report: result, signIns: [] };
        if (planned.report.kind === 'deleted' && planned.signIns.length > 0 && !networks.keys) throw new NamedOnly({ kind: 'no_keys', accountId: planned.report.accountId });
        if (planned.report.kind === 'deleted' && (planned.openParts ?? []).length > 0 && !options.storage) throw new NamedOnly({ kind: 'no_storage', accountId: planned.report.accountId });
        throw new NamedOnly(planned.report);
      });
    } catch (error) {
      if (!(error instanceof NamedOnly)) {
        if (['55P03', '40P01'].includes(codeOf(error) ?? '')) return { kind: 'busy', accountId: null };
        throw error;
      }
      looked = error.report;
    }
    if (looked.kind !== 'deleted') return looked;
    if (looked.accountId) {
      const ended = await endBilling(db, looked.accountId, options);
      if ('reason' in ended) return { kind: 'plan_not_ended', accountId: looked.accountId, ...ended };
      proof = ended;
    }
  }
  let plan: Plan;
  try {
    plan = await inTransaction(db, async ({ db: tx }) => {
      const result = await body(tx, confirm ? (locked, accountId) => guardBillingDelete(locked, accountId, proof) : undefined);
      const planned = 'report' in result ? result : { report: result, signIns: [] };
      const { report } = planned;
      // A sign-in deleted here that the network was never asked to end stays live there, out of reach: refuse first,
      // in the dry run too, so the two never differ.
      if (report.kind === 'deleted' && planned.signIns.length > 0 && !networks.keys) throw new DryRun({ kind: 'no_keys', accountId: report.accountId });
      // Parts left open would stay in storage for its own 7 days, out of reach once the rows that name them are gone.
      const { storage } = options;
      if (report.kind === 'deleted' && (planned.openParts ?? []).length > 0 && !storage) throw new DryRun({ kind: 'no_storage', accountId: report.accountId });
      if (!confirm) {
        throw new DryRun(report.kind === 'deleted' ? { kind: 'would_delete', accountId: report.accountId, removed: report.removed, signIns: planned.signIns.length } : report);
      }
      // Last before the commit, so a deletion refused or rolled back above stops no upload; one storage could not
      // stop throws, and nothing is deleted. The account's lock keeps a new upload's row from being made meanwhile;
      // one made just before, still being started in storage, finds its row gone and stops itself (`startUpload`).
      if (report.kind === 'deleted') for (const open of planned.openParts ?? []) await storage!.stopParts(uploadKey(open.id), open.uploadId);
      return planned;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.report;
    // Waited too long for a row another change holds (a schedule, a refresh), or the two waited on each other.
    if (['55P03', '40P01'].includes(codeOf(error) ?? '')) return { kind: 'busy', accountId: null };
    throw error;
  }
  let signedOut = 0;
  for (const { row, stored } of plan.signIns) if (await signOutAtNetwork(db, networks, row, stored)) signedOut += 1;
  return plan.report.kind === 'deleted' ? { ...plan.report, signIns: plan.signIns.length, signedOut } : plan.report;
}

/** Every row of one account (when there is one), its people and their addresses, in the transaction `tx`. */
async function deleteRows(tx: TxDatabase, account: string | null, userIds: string[], emails: string | string[], guard?: BillingGuard, replayCompleted = false): Promise<DeletionReport | Plan> {
  const addresses = Array.isArray(emails) ? emails : [emails];
  let accountId = account;
  const removed: Removed = {};
  let signIns: Plan['signIns'] = [];
  let openParts: NonNullable<Plan['openParts']> = [];

  if (accountId) {
    // 0. Lock the account itself: a post, a social account or a draft added for it now waits on its link to the
    // account, then fails once the account is gone. Nothing new arrives after the checks below.
    const account = await tx.execute(sql`select id from accounts where id = ${accountId} for update`);
    if (account.rows.length === 0) accountId = null;
  }

  if (accountId) {
    // 1. Lock the account's posts. A claim the worker has made but not committed holds its post's row, so this
    // waits for it and then reads the post as the claim left it.
    // A completed deletion proved the original uncertainty was settled. On the isolated restore, disregard
    // only those older copies, never an attempt newer than the deletion record. Live publishing remains busy.
    const locked = await tx.execute<{ status: string; unsettled: boolean; completed_replay: boolean }>(sql`
      select p.status, exists (
        select 1 from publish_attempts a where a.post_id = p.id and a.armed_at > now() - make_interval(mins => ${LATE_SUCCESS_MINUTES})
        and (a.phase = 'sending' or a.outcome = 'unknown')
      ) as unsettled, ${replayCompleted} and exists (
        select 1 from deleted_accounts d where d.account_id = p.account_id and d.deleted_at >= p.created_at
        and not exists (select 1 from publish_attempts a where a.post_id = p.id
          and greatest(a.claimed_at, a.armed_at, a.finished_at) > d.deleted_at)
      ) as completed_replay
      from posts p where p.account_id = ${accountId} for update of p
    `);
    if (locked.rows.some((row) => row.status === 'publishing' || (!row.completed_replay && (row.status === 'unconfirmed' || (row.status !== 'posted' && row.unsettled))))) {
      return { kind: 'busy', accountId };
    }

    // 2. The stored sign-ins, to end at each network after the commit.
    const stored = await tx
      .select({ row: socialAccounts, stored: socialAccountSecrets.secrets })
      .from(socialAccounts)
      .innerJoin(socialAccountSecrets, eq(socialAccountSecrets.socialAccountId, socialAccounts.id))
      .where(eq(socialAccounts.accountId, accountId))
      // A refresh in progress holds the stored sign-in: wait for it, so the newest one is the one ended.
      .for('update');
    signIns = stored;
    // Video uploads in parts still open in storage, a removed one the sweep has not stopped yet included.
    openParts = (await tx.execute<{ id: string; upload_id: string }>(sql`select id, upload_id from media where account_id = ${accountId} and upload_id is not null`)).rows.map((row) => ({ id: row.id, uploadId: row.upload_id }));

    const blocked = await guard?.(tx, accountId);
    if (blocked) return blocked;
    // Counted before the cascade removes them, so the report says what went.
    const counts = await tx.execute<Record<string, string>>(sql`
      select
        (select count(*) from drafts where account_id = ${accountId}) as drafts,
        (select count(*) from draft_texts t join drafts d on d.id = t.draft_id where d.account_id = ${accountId}) as draft_texts,
        (select count(*) from draft_versions v join drafts d on d.id = v.draft_id where d.account_id = ${accountId}) as draft_versions,
        (select count(*) from draft_social_accounts x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_social_accounts,
        (select count(*) from draft_media x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_media,
        (select count(*) from draft_media_choices x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_media_choices,
        (select count(*) from draft_media_networks x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_media_networks,
        (select count(*) from draft_network_details x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_network_details,
        (select count(*) from media where account_id = ${accountId}) as media,
        (select count(*) from post_media x join posts p on p.id = x.post_id where p.account_id = ${accountId}) as post_media,
        (select count(*) from posts where account_id = ${accountId}) as posts,
        (select count(*) from post_engagement_observations where account_id = ${accountId}) as post_engagement_observations,
        (select count(*) from publish_attempts a join posts p on p.id = a.post_id where p.account_id = ${accountId}) as publish_attempts,
        (select count(*) from social_accounts where account_id = ${accountId}) as social_accounts,
        (select count(*) from social_account_secrets s join social_accounts a on a.id = s.social_account_id where a.account_id = ${accountId}) as social_account_secrets,
        (select count(*) from connect_starts where account_id = ${accountId}) as connect_starts,
        (select count(*) from saved_choices where account_id = ${accountId}) as saved_choices,
        (select count(*) from publishing_preferences where account_id = ${accountId}) as publishing_preferences,
        (select count(*) from post_templates where account_id = ${accountId}) as post_templates,
        (select count(*) from assistants where account_id = ${accountId}) as assistants,
        (select count(*) from assistant_social_accounts x join assistants a on a.id = x.assistant_id where a.account_id = ${accountId}) as assistant_social_accounts,
        (select count(*) from assistant_actions where account_id = ${accountId}) as assistant_actions,
        (select count(*) from undo_links where account_id = ${accountId}) as undo_links,
        (select count(*) from subscriptions where account_id = ${accountId}) as subscriptions,
        (select count(*) from sandbox_checkouts where account_id = ${accountId}) as sandbox_checkouts,
        (select count(*) from checkout_transactions where account_id = ${accountId}) as checkout_transactions,
        (select count(*) from memberships where account_id = ${accountId}) as memberships`);
    // A payment provider's event keeps its record, its account emptied by the cascade (`billing_events.account_id`).
    for (const [table, n] of Object.entries(counts.rows[0] ?? {})) if (Number(n) > 0) removed[table] = Number(n);
  }

  if (userIds.length > 0) {
    const ids = sql.join(
      userIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const counts = await tx.execute<Record<string, string>>(sql`
      select
        (select count(*) from auth_sessions where user_id in (${ids})) as auth_sessions,
        (select count(*) from terms_change_emails where user_id in (${ids})) as terms_change_emails,
        (select count(*) from auth_sign_in_methods where user_id in (${ids})) as auth_sign_in_methods,
        (select count(*) from auth_oauth_refresh_tokens where user_id in (${ids})) as auth_oauth_refresh_tokens,
        (select count(*) from auth_oauth_access_tokens where user_id in (${ids})) as auth_oauth_access_tokens,
        (select count(*) from auth_oauth_consents where user_id in (${ids})) as auth_oauth_consents,
        (select count(*) from auth_device_codes where user_id in (${ids})) as auth_device_codes`);
    for (const [table, n] of Object.entries(counts.rows[0] ?? {})) if (Number(n) > 0) removed[table] = Number(n);
    // A waiting password-reset link keeps whose it is as the person's id (its purpose is stored hashed).
    // An AI assistant's sign-in code that waits to be exchanged (10 minutes) keeps the person's id inside its value.
    const people = sql.join(userIds.map((id) => sql`${id}`), sql`, `);
    count(
      removed,
      'auth_one_time_codes',
      await tx.execute(
        sql`delete from auth_one_time_codes where value in (${people}) or (case when pg_input_is_valid(value, 'jsonb') then value::jsonb ->> 'userId' end) in (${people})`,
      ),
    );
    if (!accountId) count(removed, 'memberships', await tx.execute(sql`delete from memberships where user_id in (${ids})`));
    count(removed, 'auth_users', await tx.execute(sql`delete from auth_users where id in (${ids})`));
  }

  if (accountId) {
    // The account's stored files (images and videos, their small copies, and each upload's own file) are written
    // down as "to delete" before the cascade removes the rows that name them: the sweep then removes each from
    // storage (media/media.ts, `removeDeletedFiles`), and its copy in the backup bucket 7 days later
    // (media/backup.ts, `removeOldBackups`). In this transaction, so a deletion that is undone leaves no file marked.
    await tx.execute(sql`
      insert into storage_deletions (storage_key)
      select 'uploads/' || id::text from media where account_id = ${accountId}
      union all
      select storage_key from media where account_id = ${accountId} and storage_key is not null
      union all
      select small_key from media where account_id = ${accountId} and small_key is not null`);
    // The cascade takes everything that hangs on the account.
    count(removed, 'accounts', await tx.execute(sql`delete from accounts where id = ${accountId}`));
    // The time is the deletion's end by the database clock (`clock_timestamp()`, not the transaction's start), since
    // PostHog's wait counts from it. Deleted again after a restore, the account may have sent events since the
    // backup, so the time is the new deletion's and PostHog is asked again.
    await tx.execute(
      sql`insert into deleted_accounts (account_id, deleted_at) values (${accountId}, clock_timestamp())
          on conflict (account_id) do update set deleted_at = excluded.deleted_at, analytics_deleted_at = null`,
    );
  }
  for (const address of addresses) count(removed, 'early_access_signups', await tx.execute(sql`delete from early_access_signups where email = ${storedEmail(address)}`));

  return { report: { kind: 'deleted', accountId, removed, signIns: signIns.length, signedOut: 0 }, signIns, openParts };
}

/**
 * The storage a deletion stops open uploads with, as this process's settings name it: `null` with none set, or the
 * names of the settings missing when they are half there (never a value).
 */
export function storageForDeletion(env: Record<string, string | undefined>): Storage | null | { missing: string[] } {
  const config = readStorageConfig(env);
  if (config === null || 'missing' in config) return config;
  return createStorage(config);
}

/** How long the sweep and `--analytics` keep asking PostHog again after it accepted a deletion. */
export const ASK_AGAIN_DAYS = 7;

/** What `deleteAnalytics` did. */
export type AnalyticsDeletion =
  /** No `POSTHOG_KEY` here: nothing was sent to PostHog from this copy, and nothing was asked of it. */
  | { kind: 'off' }
  /** `POSTHOG_KEY` is set without what deletes at PostHog. Nothing was asked. */
  | { kind: 'missing'; names: string[] }
  /**
   * The dry run: `waiting` deleted accounts wait for PostHog's yes, `again` would be asked again, and `off` accounts
   * turned sharing off wait for its yes or got it within `ASK_AGAIN_DAYS`. Nothing was asked.
   */
  | { kind: 'would_delete'; waiting: number; again: number; off: number }
  /**
   * PostHog was asked about `waiting` deleted accounts never accepted, `again` accepted within `ASK_AGAIN_DAYS`,
   * and `off` accounts turned off (still off when their batch was asked); it accepted `deleted` of the deleted ones and `offDeleted`
   * of the others, and `failed` were not deleted, for the reason in `failure`. `waitedMs` is how long it first waited
   * for events still on their way.
   */
  | { kind: 'done'; waiting: number; again: number; off: number; deleted: number; offDeleted: number; failed: number; failure: string | null; waitedMs: number }
  /** The hourly sweep only: it failed before asking (the database did not answer), for the reason in `failure`. */
  | { kind: 'failed'; failure: string };

/**
 * Deletes at PostHog what it holds for deleted accounts: those named (right after a deletion), or with none named
 * (the API's hourly sweep, and `delete-account --analytics`) every account in `deleted_accounts` still waiting for
 * PostHog's yes, those it accepted within `ASK_AGAIN_DAYS`, and every account turned off in "Share how I use Builtiz"
 * that waits for PostHog's yes or got it within `ASK_AGAIN_DAYS` (`accounts.analytics_deleted_at`; the accounts
 * migration 0017 turned off carry a sentinel and are never asked). Asked again because PostHog deletes only the events
 * it holds when asked, and an event can arrive later still: the library keeps a batch that could not reach PostHog and
 * sends it at a later flush. Asking twice does no harm.
 *
 * It first waits until `waitMs` (by default `IN_FLIGHT_MS`) has passed since the latest of their deletions, or, with
 * `skipYoung`, leaves those younger than that to the deletion still waiting for them. A yes fills
 * `analytics_deleted_at`, only for the deletion or the switch it answered: a row deleted again meanwhile (after a
 * restore), or switched since, keeps waiting. A failure leaves it empty. Each batch of accounts turned off is read
 * again just before its call: one turned on meanwhile is counted now, and keeps its person. Without `confirm` it only
 * counts, and asks PostHog nothing. Accounts a restore brought back wait for `--again` first.
 */
export async function deleteAnalytics(
  db: Database,
  setup: DeleterSetup,
  options: { confirm: boolean; accountIds?: string[]; waitMs?: number; sleep?: (ms: number) => Promise<void>; skipYoung?: boolean; batch?: number },
): Promise<AnalyticsDeletion> {
  if (setup.kind === 'off') return { kind: 'off' };
  if (setup.kind === 'missing') return { kind: 'missing', names: setup.names };
  const named = options.accountIds;
  if (named && named.length === 0) {
    return options.confirm
      ? { kind: 'done', waiting: 0, again: 0, off: 0, deleted: 0, offDeleted: 0, failed: 0, failure: null, waitedMs: 0 }
      : { kind: 'would_delete', waiting: 0, again: 0, off: 0 };
  }
  const waitMs = options.waitMs ?? IN_FLIGHT_MS;
  const size = options.batch ?? DELETE_BATCH;
  const ids = named ? sql.join(named.map((id) => sql`${id}::uuid`), sql`, `) : null;
  // The age by the database's clock, which wrote `deleted_at`, so the host's clock cannot shorten the wait.
  const rows = await db.execute<{ account_id: string; deleted_at: string; age_ms: number; accepted: boolean }>(sql`
    select d.account_id, d.deleted_at::text as deleted_at, (extract(epoch from (clock_timestamp() - d.deleted_at)) * 1000)::float8 as age_ms,
           d.analytics_deleted_at is not null as accepted
    from deleted_accounts d
    where not exists (select 1 from accounts a where a.id = d.account_id)
      and ${
        ids
          ? sql`d.analytics_deleted_at is null and d.account_id in (${ids})`
          : sql`(d.analytics_deleted_at is null or d.analytics_deleted_at > now() - make_interval(days => ${ASK_AGAIN_DAYS}))`
      }
    order by d.deleted_at`);
  const young = (row: { age_ms: number }) => options.skipYoung === true && Number(row.age_ms) < waitMs;
  const found = rows.rows.filter((row) => !young(row));
  const waiting = found.filter((row) => !row.accepted).length;
  const again = found.length - waiting;
  // Turned off and still off, waiting for PostHog's yes or within the week after it; its age counts from the switch.
  const turnedOff = ids ? [] : (await readTurnedOff(db)).filter((row) => !young(row));
  if (!options.confirm) return { kind: 'would_delete', waiting, again, off: turnedOff.length };

  const youngest = [...found, ...turnedOff].reduce((least, row) => Math.min(least, Number(row.age_ms)), Number.POSITIVE_INFINITY);
  const waitedMs = Number.isFinite(youngest) ? Math.max(0, Math.ceil(waitMs - youngest)) : 0;
  if (waitedMs > 0) await (options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(waitedMs);

  let deleted = 0;
  let failed = 0;
  let failure: string | null = null;
  for (let at = 0; at < found.length; at += size) {
    const batch = found.slice(at, at + size);
    const result = await setup.deleter.deletePersons(batch.map((row) => row.account_id));
    if (!result.deleted) {
      failed += batch.length;
      failure ??= result.kind;
      continue;
    }
    // Only the deletion PostHog was asked about: one deleted again meanwhile has a newer `deleted_at`, and waits.
    // An earlier yes keeps its time, so asking again never stretches the week.
    const pairs = sql.join(batch.map((row) => sql`(${row.account_id}::uuid, ${row.deleted_at}::timestamptz)`), sql`, `);
    const marked = await db.execute(sql`
      update deleted_accounts d set analytics_deleted_at = coalesce(d.analytics_deleted_at, now())
      from (values ${pairs}) as asked (account_id, deleted_at)
      where d.account_id = asked.account_id and d.deleted_at = asked.deleted_at`);
    deleted += marked.rowCount ?? 0;
    if (batch.length > (marked.rowCount ?? 0)) {
      failed += batch.length - (marked.rowCount ?? 0);
      failure ??= 'deleted again meanwhile';
    }
  }
  const off = await askTurnedOff(db, setup.deleter, turnedOff, size);
  failed += off.failed;
  failure ??= off.failure;
  return { kind: 'done', waiting, again, off: off.asked, deleted, offDeleted: off.deleted, failed, failure, waitedMs };
}

/** An account turned off: its id and the switch's time, exactly as stored. */
export type TurnedOff = {
  id: string;
  off_at: string;
  age_ms: number;
};

/**
 * Every account turned off that waits for PostHog's yes, or got it within `ASK_AGAIN_DAYS` (the sentinel of migration
 * 0020 is older than that, so those accounts are never read).
 */
export async function readTurnedOff(db: Database): Promise<TurnedOff[]> {
  const result = await db.execute<TurnedOff>(sql`
    select id, analytics_off_at::text as off_at, (extract(epoch from (clock_timestamp() - analytics_off_at)) * 1000)::float8 as age_ms
    from accounts
    where analytics_off_at is not null
      and (analytics_deleted_at is null or analytics_deleted_at > now() - make_interval(days => ${ASK_AGAIN_DAYS}))
    order by analytics_off_at`);
  return result.rows;
}

/**
 * Asks PostHog to delete what it holds for accounts turned off, `size` at a time. Each batch is read again just
 * before its call, so only accounts still off since the same switch are asked: one turned on (or off again) since it
 * was read keeps its person. A yes fills `analytics_deleted_at` for that switch only, keeping an earlier yes's time.
 *
 * Known limit: an account turned on in the milliseconds between that read and PostHog's handling of the call loses
 * the person its turn on just set (its sign-up day, how it signs in, and `account_created`); its next events make the
 * person again. Asked hourly for the week after the yes, an account meets that window about 168 times, each a few
 * milliseconds wide. Accepted: the loss is a few properties, and asking for the week covers events that arrive late.
 */
export async function askTurnedOff(
  db: Database,
  deleter: PersonDeleter,
  rows: ReadonlyArray<Pick<TurnedOff, 'id' | 'off_at'>>,
  size: number = DELETE_BATCH,
): Promise<{ asked: number; deleted: number; failed: number; failure: string | null }> {
  let asked = 0;
  let deleted = 0;
  let failed = 0;
  let failure: string | null = null;
  for (let at = 0; at < rows.length; at += size) {
    const read = rows.slice(at, at + size);
    const pairs = sql.join(read.map((row) => sql`(${row.id}::uuid, ${row.off_at}::timestamptz)`), sql`, `);
    const still = (
      await db.execute<{ id: string; off_at: string }>(sql`
        select a.id, a.analytics_off_at::text as off_at from accounts a
        join (values ${pairs}) as read (id, off_at) on a.id = read.id and a.analytics_off_at = read.off_at`)
    ).rows;
    if (still.length === 0) continue;
    asked += still.length;
    const result = await deleter.deletePersons(still.map((row) => row.id));
    if (!result.deleted) {
      failed += still.length;
      failure ??= result.kind;
      continue;
    }
    deleted += await markTurnedOffDeleted(db, still);
  }
  return { asked, deleted, failed, failure };
}

/** Records PostHog's yes for these switches, only where the account is still off since the same one. */
export async function markTurnedOffDeleted(db: Database, rows: ReadonlyArray<{ id: string; off_at: string }>): Promise<number> {
  if (rows.length === 0) return 0;
  const pairs = sql.join(rows.map((row) => sql`(${row.id}::uuid, ${row.off_at}::timestamptz)`), sql`, `);
  const marked = await db.execute(sql`
    update accounts a set analytics_deleted_at = coalesce(a.analytics_deleted_at, now())
    from (values ${pairs}) as asked (id, off_at)
    where a.id = asked.id and a.analytics_off_at = asked.off_at`);
  return marked.rowCount ?? 0;
}

function count(removed: Removed, table: string, result: { rowCount: number | null }): void {
  const n = result.rowCount ?? 0;
  if (n > 0) removed[table] = (removed[table] ?? 0) + n;
}

/** The Postgres error code of a failed query, through the wrapper Drizzle puts around it. */
export function codeOf(error: unknown): string | undefined {
  for (let at: unknown = error, depth = 0; at && typeof at === 'object' && depth < 4; at = (at as { cause?: unknown }).cause, depth += 1) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}
