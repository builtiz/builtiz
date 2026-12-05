import { DELETE_BATCH, IN_FLIGHT_MS, type DeleterSetup } from '@builtiz/analytics';
import { inTransaction, socialAccounts, socialAccountSecrets, type Database, type SocialAccountRow, type TxDatabase } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import { signOutAtNetwork, type Networks } from './networks/social-accounts.js';

/**
 * Deleting a whole account on a person's request (the 19 Nov hard delete; the clocks decided 25 Nov: what came
 * from a network within 24 hours, the rest within 7 days). Until in-app delete exists, `pnpm delete-account` runs
 * this by hand on each emailed request (docs/account-deletion.md).
 *
 * One transaction, in this order:
 * 0. The person's row, then the account's row, are locked: a post, draft or social account added now waits, then
 *    goes too. An address two people share in different capitals, or an account two people share, is refused.
 * 1. The account's posts are locked. A post the worker is sending (`publishing`) stops it: nothing is deleted and
 *    the command says to run it again, so a post is never deleted under a send. A claim the worker starts later
 *    waits on the lock, then finds no row, so nothing posts after the command says it is done.
 * 2. The stored network sign-ins are read and locked (a refresh in progress is waited for). Without
 *    `TOKEN_KEYS` they could not be ended at the network, so the command refuses, in the dry run too. Then every
 *    row is deleted: the account and what hangs on it (drafts,
 *    posts, social accounts and their sign-ins, saved choices, sign-in starts), its people with their devices,
 *    sign-in methods and waiting links, and the address on the launch list.
 * 3. The account's id and the time go in `deleted_accounts`, so a restore from an older backup deletes it again.
 * After the commit each network is asked to end its sign-in, as Disconnect does. Its answer changes nothing.
 * Then `deleteAnalytics` deletes what PostHog holds for the account (the command calls it): it waits until an event
 * sent before the commit has normally reached PostHog, then asks PostHog, and records PostHog's yes in
 * `deleted_accounts.analytics_deleted_at`. Where `POSTHOG_KEY` is set without the personal key that deletes there,
 * the command refuses before deleting anything, in the dry run too.
 * A lock held past the transaction's lock timeout, or a deadlock, answers `busy`: nothing was deleted.
 *
 * Without `confirm` the same transaction runs, counts, and is rolled back: the dry run cannot differ from the
 * real one. The report counts rows by table and never names the person.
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
  /** `POSTHOG_KEY` is set here without what deletes at PostHog (`names`), so the account's analytics could not be deleted. Nothing was deleted. */
  | { kind: 'no_analytics_keys'; names: string[] };

/** What the deletion needs from analytics: how this process deletes at PostHog (`deleterFromEnv`). */
export interface DeletionOptions {
  confirm: boolean;
  analytics?: DeleterSetup;
}

/** The address as the sign-in library and the launch list store it. */
export function storedEmail(email: string): string {
  return email.trim().toLowerCase();
}

class DryRun extends Error {
  constructor(readonly report: DeletionReport) {
    super('dry run');
  }
}

/** Deletes the account a person signs in with by this address, or, with `confirm: false`, says what it would delete. */
export async function deleteAccount(db: Database, networks: Networks, email: string, options: DeletionOptions): Promise<DeletionReport> {
  if (options.analytics?.kind === 'missing') return { kind: 'no_analytics_keys', names: options.analytics.names };
  const address = storedEmail(email);
  return run(db, networks, options.confirm, async (tx) => {
    const people = await tx.execute<{ id: string; account_id: string | null; members: number }>(
      sql`select u.id, m.account_id, (select count(*)::int from memberships o where o.account_id = m.account_id) as members
          from auth_users u left join memberships m on m.user_id = u.id where lower(u.email) = ${address} for update of u`,
    );
    if (people.rows.length > 1) return { kind: 'ambiguous' };
    const person = people.rows[0];
    if (person?.account_id && person.members > 1) return { kind: 'shared', accountId: person.account_id };
    if (!person) {
      const removed: Removed = {};
      count(removed, 'early_access_signups', await tx.execute(sql`delete from early_access_signups where email = ${address}`));
      return { kind: 'no_account', removed };
    }
    return deleteRows(tx, person.account_id, [person.id], address);
  });
}

/**
 * After a restore: deletes again every account in `deleted_accounts` that the backup brought back, with its people.
 * Safe to run any number of times.
 */
export async function deleteAgain(db: Database, networks: Networks, options: DeletionOptions): Promise<{ found: number; deleted: number; busy: number; refused: number; failed: number }> {
  const back = await db.execute<{ account_id: string }>(sql`select d.account_id from deleted_accounts d join accounts a on a.id = d.account_id order by d.deleted_at`);
  const tally = { found: back.rows.length, deleted: 0, busy: 0, refused: 0, failed: 0 };
  // Without the key that deletes at PostHog, what the restored accounts sent since the backup could not be deleted there.
  if (options.analytics?.kind === 'missing') return { ...tally, refused: tally.found };
  for (const { account_id: accountId } of back.rows) {
    // One account at a time, each in its own transaction: a failure on one never hides what was done to the others.
    const report = await run(db, networks, options.confirm, async (tx) => {
      const members = await tx.execute<{ user_id: string; email: string }>(
        sql`select m.user_id, u.email from memberships m join auth_users u on u.id = m.user_id where m.account_id = ${accountId}`,
      );
      return deleteRows(
        tx,
        accountId,
        members.rows.map((row) => row.user_id),
        members.rows.map((row) => row.email),
      );
    }).catch((error: unknown) => {
      // Counted and named by its code only: the error's words can carry the account's addresses.
      console.error(`[delete-account] Account ${accountId} failed: code ${codeOf(error) ?? 'none'}.`);
      return undefined;
    });
    if (!report) tally.failed += 1;
    else if (report.kind === 'deleted') tally.deleted += 1;
    else if (report.kind === 'busy') tally.busy += 1;
    else if (report.kind !== 'would_delete') tally.refused += 1;
  }
  return tally;
}

interface Plan {
  report: DeletionReport;
  /** Sign-ins to end at their networks once the deletion is committed. */
  signIns: { row: SocialAccountRow; stored: string }[];
}

async function run(db: Database, networks: Networks, confirm: boolean, body: (tx: TxDatabase) => Promise<DeletionReport | Plan>): Promise<DeletionReport> {
  let plan: Plan;
  try {
    plan = await inTransaction(db, async ({ db: tx }) => {
      const result = await body(tx);
      const planned = 'report' in result ? result : { report: result, signIns: [] };
      const { report } = planned;
      // A sign-in deleted here that the network was never asked to end stays live there, out of reach: refuse first,
      // in the dry run too, so the two never differ.
      if (report.kind === 'deleted' && planned.signIns.length > 0 && !networks.keys) throw new DryRun({ kind: 'no_keys', accountId: report.accountId });
      if (!confirm) {
        throw new DryRun(report.kind === 'deleted' ? { kind: 'would_delete', accountId: report.accountId, removed: report.removed, signIns: planned.signIns.length } : report);
      }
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
async function deleteRows(tx: TxDatabase, account: string | null, userIds: string[], emails: string | string[]): Promise<DeletionReport | Plan> {
  const addresses = Array.isArray(emails) ? emails : [emails];
  let accountId = account;
  const removed: Removed = {};
  let signIns: Plan['signIns'] = [];

  if (accountId) {
    // 0. Lock the account itself: a post, a social account or a draft added for it now waits on its link to the
    // account, then fails once the account is gone. Nothing new arrives after the checks below.
    const account = await tx.execute(sql`select id from accounts where id = ${accountId} for update`);
    if (account.rows.length === 0) accountId = null;
  }

  if (accountId) {
    // 1. Lock the account's posts. A claim the worker has made but not committed holds its post's row, so this
    // waits for it and then reads the post as the claim left it.
    const locked = await tx.execute<{ status: string }>(sql`select status from posts where account_id = ${accountId} for update`);
    if (locked.rows.some((row) => row.status === 'publishing')) return { kind: 'busy', accountId };

    // 2. The stored sign-ins, to end at each network after the commit.
    const stored = await tx
      .select({ row: socialAccounts, stored: socialAccountSecrets.secrets })
      .from(socialAccounts)
      .innerJoin(socialAccountSecrets, eq(socialAccountSecrets.socialAccountId, socialAccounts.id))
      .where(eq(socialAccounts.accountId, accountId))
      // A refresh in progress holds the stored sign-in: wait for it, so the newest one is the one ended.
      .for('update');
    signIns = stored;

    // Counted before the cascade removes them, so the report says what went.
    const counts = await tx.execute<Record<string, string>>(sql`
      select
        (select count(*) from drafts where account_id = ${accountId}) as drafts,
        (select count(*) from draft_texts t join drafts d on d.id = t.draft_id where d.account_id = ${accountId}) as draft_texts,
        (select count(*) from draft_versions v join drafts d on d.id = v.draft_id where d.account_id = ${accountId}) as draft_versions,
        (select count(*) from draft_social_accounts x join drafts d on d.id = x.draft_id where d.account_id = ${accountId}) as draft_social_accounts,
        (select count(*) from posts where account_id = ${accountId}) as posts,
        (select count(*) from publish_attempts a join posts p on p.id = a.post_id where p.account_id = ${accountId}) as publish_attempts,
        (select count(*) from social_accounts where account_id = ${accountId}) as social_accounts,
        (select count(*) from social_account_secrets s join social_accounts a on a.id = s.social_account_id where a.account_id = ${accountId}) as social_account_secrets,
        (select count(*) from connect_starts where account_id = ${accountId}) as connect_starts,
        (select count(*) from saved_choices where account_id = ${accountId}) as saved_choices,
        (select count(*) from assistants where account_id = ${accountId}) as assistants,
        (select count(*) from assistant_social_accounts x join assistants a on a.id = x.assistant_id where a.account_id = ${accountId}) as assistant_social_accounts,
        (select count(*) from assistant_actions where account_id = ${accountId}) as assistant_actions,
        (select count(*) from undo_links where account_id = ${accountId}) as undo_links,
        (select count(*) from memberships where account_id = ${accountId}) as memberships`);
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
        (select count(*) from auth_sign_in_methods where user_id in (${ids})) as auth_sign_in_methods,
        (select count(*) from auth_oauth_refresh_tokens where user_id in (${ids})) as auth_oauth_refresh_tokens,
        (select count(*) from auth_oauth_access_tokens where user_id in (${ids})) as auth_oauth_access_tokens,
        (select count(*) from auth_oauth_consents where user_id in (${ids})) as auth_oauth_consents`);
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

  return { report: { kind: 'deleted', accountId, removed, signIns: signIns.length, signedOut: 0 }, signIns };
}

/** How long `--analytics` keeps asking PostHog again after it accepted a deletion. */
export const ASK_AGAIN_DAYS = 7;

/** What `deleteAnalytics` did. */
export type AnalyticsDeletion =
  /** No `POSTHOG_KEY` here: nothing was sent to PostHog from this copy, and nothing was asked of it. */
  | { kind: 'off' }
  /** `POSTHOG_KEY` is set without what deletes at PostHog. Nothing was asked. */
  | { kind: 'missing'; names: string[] }
  /**
   * The dry run: `waiting` deleted accounts wait for PostHog's yes, `again` would be asked again, and `off` accounts
   * turned sharing off within `ASK_AGAIN_DAYS`. Nothing was asked.
   */
  | { kind: 'would_delete'; waiting: number; again: number; off: number }
  /**
   * PostHog was asked about `waiting` deleted accounts never accepted, `again` accepted within `ASK_AGAIN_DAYS`,
   * and `off` accounts that turned sharing off within it; it accepted `deleted` of the deleted ones and `offDeleted`
   * of the others, and `failed` were not deleted, for the reason in `failure`. `waitedMs` is how long it first waited
   * for events still on their way.
   */
  | { kind: 'done'; waiting: number; again: number; off: number; deleted: number; offDeleted: number; failed: number; failure: string | null; waitedMs: number };

/**
 * Deletes at PostHog what it holds for deleted accounts: those named (right after a deletion), or with none named
 * (`delete-account --analytics`) every account in `deleted_accounts` still waiting for PostHog's yes, those it
 * accepted within `ASK_AGAIN_DAYS`, and every account that turned "Share how I use Builtiz" off within it (the
 * switch deletes in the background, and nothing records its answer). Asked again because PostHog deletes only the events it holds when asked, and an
 * event can arrive later still: the library keeps a batch that could not reach PostHog and sends it at a later
 * flush. Asking twice does no harm.
 *
 * It first waits until `waitMs` (by default `IN_FLIGHT_MS`) has passed since the latest of their deletions. A yes
 * fills `analytics_deleted_at`, only for the deletion it answered: a row deleted again meanwhile (after a restore)
 * keeps waiting. A failure leaves it empty. Without `confirm` it only counts, and asks PostHog nothing. Accounts a
 * restore brought back wait for `--again` first.
 */
export async function deleteAnalytics(
  db: Database,
  setup: DeleterSetup,
  options: { confirm: boolean; accountIds?: string[]; waitMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<AnalyticsDeletion> {
  if (setup.kind === 'off') return { kind: 'off' };
  if (setup.kind === 'missing') return { kind: 'missing', names: setup.names };
  const named = options.accountIds;
  if (named && named.length === 0) {
    return options.confirm
      ? { kind: 'done', waiting: 0, again: 0, off: 0, deleted: 0, offDeleted: 0, failed: 0, failure: null, waitedMs: 0 }
      : { kind: 'would_delete', waiting: 0, again: 0, off: 0 };
  }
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
  const found = rows.rows;
  const waiting = found.filter((row) => !row.accepted).length;
  const again = found.length - waiting;
  // Turned off, and still off: the account's own row says so; its age counts from the switch.
  const readTurnedOff = async () =>
    ids
      ? []
      : (
          await db.execute<{ id: string; off_at: string; age_ms: number }>(sql`
            select id, analytics_off_at::text as off_at, (extract(epoch from (clock_timestamp() - analytics_off_at)) * 1000)::float8 as age_ms
            from accounts where analytics_off_at > now() - make_interval(days => ${ASK_AGAIN_DAYS})`)
        ).rows;
  let turnedOff = await readTurnedOff();
  if (!options.confirm) return { kind: 'would_delete', waiting, again, off: turnedOff.length };

  const waitMs = options.waitMs ?? IN_FLIGHT_MS;
  const youngest = [...found, ...turnedOff].reduce((least, row) => Math.min(least, Number(row.age_ms)), Number.POSITIVE_INFINITY);
  const waitedMs = Number.isFinite(youngest) ? Math.max(0, Math.ceil(waitMs - youngest)) : 0;
  if (waitedMs > 0) await (options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(waitedMs);
  if (turnedOff.length > 0) {
    // Read again after the wait: an account turned on again meanwhile is counted now, and must keep its person.
    const still = new Set((await readTurnedOff()).map((row) => `${row.id} ${row.off_at}`));
    turnedOff = turnedOff.filter((row) => still.has(`${row.id} ${row.off_at}`));
  }

  let deleted = 0;
  let failed = 0;
  let failure: string | null = null;
  for (let at = 0; at < found.length; at += DELETE_BATCH) {
    const batch = found.slice(at, at + DELETE_BATCH);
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
  let offDeleted = 0;
  for (let at = 0; at < turnedOff.length; at += DELETE_BATCH) {
    const batch = turnedOff.slice(at, at + DELETE_BATCH);
    const result = await setup.deleter.deletePersons(batch.map((row) => row.id));
    if (result.deleted) offDeleted += batch.length;
    else {
      failed += batch.length;
      failure ??= result.kind;
    }
  }
  return { kind: 'done', waiting, again, off: turnedOff.length, deleted, offDeleted, failed, failure, waitedMs };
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
