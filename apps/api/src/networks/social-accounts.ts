import { deletionRefusal, mayPublish } from '../deletion-hold.js';
import { MISSED_HOLD_PROBLEMS, SOCIAL_VERIFIED_CAPABILITIES } from '@builtiz/contracts';
import { randomUUID } from 'node:crypto';
import { afterCommit, refreshNetworksConnected, seedTime } from '../analytics-events.js';
import type { Storage } from '../media/storage.js';
import { sendEvent } from '@builtiz/analytics';
import {
  channelAddress,
  ConnectRefused,
  NETWORKS,
  postAddress as linkedinPostAddress,
  RenewalDeferred,
  renewalOf,
  RULES,
  SignInEnded,
  telegramPostAddress,
  xPostAddress,
  type BaseContext,
  type Connection,
  type Connector,
  type Network,
  type NetworkAccount,
  type Problem,
  type Renewal,
  type Secrets,
} from '@builtiz/connectors';
import { draftSocialAccounts, inTransaction, posts, socialAccountSecrets, socialAccounts, type Database, type SocialAccountRow, type SocialNetwork, type TxDatabase } from '@builtiz/db';
import type { Queue, SqlExecutor } from '@builtiz/queue';
import { and, not, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { destinationDisplayName } from './destination-name.js';
import { isUniqueBreak } from '../unique-break.js';
import { reportError } from '../error-reports.js';
import { lockPlan, type Billing } from '../billing/plans.js';
import { reencryptConnectStarts } from './connect-start-keys.js';
import { recordRun, SWEEP_SECONDS, KEY_NOT_IN_USE_JOB, UNREAD_JOB } from '../job-runs.js';
import { keyStanding, mayStoreUnderNewest, recordedKey } from './key-records.js';
import { KEY_SERVICES, keysSaid, passedStartHere, SERVICE_NAME } from './keys-held.js';
import { KeyNotInUse, KeysCannotRead, type TokenKeys } from './secrets.js';
import { overCount, type CheckPlace, type Refusal } from './schedule-checks.js';
import { reencryptUploadSessions } from './upload-session.js';
import { contextFor, reencryptServerApps } from './server-apps.js';
import { networkFailureLine } from './private-log.js';

/**
 * Social accounts: a person's account on a network, connected so Builtiz can
 * post there. This file is the only one that reads or writes the stored
 * sign-in. Nothing here ever logs it or answers it.
 */
export interface Networks {
  connectors: Record<Network, Connector>;
  /** The networks this copy can connect: one that signs people in on its own page needs its app's keys. */
  offered: Network[];
  /** Networks not offered whose accounts already here can still be reconnected (their app values are set). */
  reconnectable?: Network[];
  /**
   * Networks offered only to the accounts listed, by account id, while the network's own review runs
   * (`<NETWORK>_OFFERED=accounts`, `networks.ts`). Read with `offeredTo`, never alone.
   */
  offeredOnlyTo?: Partial<Record<Network, string[]>>;
  /** Networks that post only from a private account, seen only by the person, until they approve Builtiz (TikTok). */
  privateOnly?: Network[];
  /** Undefined when `TOKEN_KEYS` is not set: nothing can be connected. */
  keys: TokenKeys | undefined;
  base: BaseContext;
  /** Told once when a social account goes from connected to needing a reconnect, so its owner can be emailed. Never throws. */
  onNeedsReconnecting?: (socialAccountId: string) => void;
  /**
   * Told once per hold when Builtiz's own account at a network cannot post (X: out of credit), so the instance's
   * owner can be emailed. `detail` is the network's own words. Answers true once the email went out; false sends it
   * again at the next hold. Never throws.
   */
  onHeld?: (network: Network, detail: string) => Promise<boolean>;
  /** Where the editor's people search asks Bluesky: its public search, or the stand-in when BLUESKY_DEV_URL is set. */
  blueskySearchUrl?: string;
  /** Tests and local demos (a `*_DEV_URL` is set): a network's server may be a stand-in on this machine, over http. */
  localServers?: boolean;
  /** Tests only: how long a post's extras may take, in place of 30 seconds. */
  prepareMs?: number;
  /** Tests only: how long a post's images may take in all, in place of 150 seconds. */
  imagesMs?: number;
  /** Plans and their limits (BILLING, `billing/plans.ts`). Undefined: billing is off, and nothing counts a plan. */
  billing?: Billing | undefined;
  /** Where people's images are stored. Without it a post with images is not sent (the worker; the API never reads a file to post it). */
  storage?: Storage | null | undefined;
  /** VIDEO_OFFERED "on": people can add videos (with storage set up). Off: uploads take images only; a video already kept stays. */
  video?: boolean;
  /**
   * The address a network that fetches images (`ImageRules.byAddress`, Threads) is given for one image of a post
   * (media/post-images.ts). The worker sets it from APP_URL and TOKEN_KEYS; without it such a post is not sent.
   */
  imageAddress?: ((postId: string, mediaId: string) => string) | undefined;
  /**
   * The media address (media/media-host.ts) for a network that fetches the files after taking the post
   * (`ImageRules.fetchedAfterTake`, TikTok). The worker sets it from MEDIA_HOST and TOKEN_KEYS; without it such a post
   * is not sent.
   */
  mediaAddress?: ((postId: string, fileId: string, expiresAt: Date) => string) | undefined;
}

/**
 * The networks this account may connect: those offered to everyone, and each network offered only to listed accounts
 * whose list holds it. Every place that offers Connect reads this, never `offered` alone.
 */
export function offeredTo(networks: Pick<Networks, 'offered' | 'offeredOnlyTo'>, accountId: string): Network[] {
  const id = accountId.toLowerCase();
  return NETWORKS.filter((network) => networks.offered.includes(network) || (networks.offeredOnlyTo?.[network]?.includes(id) ?? false));
}

export const boundTo = (socialAccountId: string) => `social_account_secrets:${socialAccountId}:secrets`;

export const asNetworkAccount = (row: SocialAccountRow): NetworkAccount => ({
  networkAccountId: row.networkAccountId,
  handle: row.handle,
  name: row.name,
  serverUrl: row.serverUrl,
  avatarUrl: row.avatarUrl,
  senderName: row.senderName,
});

export type ConnectResult =
  | {
      kind: 'connected';
      row: SocialAccountRow;
      /** Posts that were on hold and are scheduled again, and the time of the first of them. */
      scheduledAgain: number;
      nextAt: Date | null;
      /** Missed connection holds the person can give new times together. */
      stillOnHold: number;
    }
  | { kind: 'refused'; problem: ConnectRefused['problem']; retryAfterSeconds?: number | undefined }
  | { kind: 'unavailable'; problem: 'not_offered' | 'connection_changed' }
  | { kind: 'turned_off' };

/**
 * Connect, and Reconnect, with what the person typed (a network with `signIn: 'app-password'`). The network
 * checks the handle and the app password; then the connection is saved (`saveConnection`). The app password
 * itself is never stored.
 */
export async function connect(
  db: Database,
  queue: Pick<Queue, 'schedulePublish' | 'scheduleCheck'>,
  networks: Networks,
  accountId: string,
  network: Network,
  input: { handle: string; password: string },
): Promise<ConnectResult> {
  if (!networks.keys) return { kind: 'turned_off' };
  // Before the network is asked: a sign-in made there and then kept nowhere helps nobody.
  if (!(await mayStore(db, networks.keys))) throw new KeyNotInUse(networks.keys.ids()[0] ?? '');
  const connector = networks.connectors[network];
  if (!connector.connect) throw new Error(`${network} signs people in on its own page`);
  let connection: Connection;
  try {
    connection = await connector.connect(input, networks.base);
  } catch (error) {
    if (error instanceof ConnectRefused) {
      console.log(networkFailureLine({ kind: 'connect_refused', problem: error.problem }));
      return { kind: 'refused', problem: error.problem, retryAfterSeconds: error.retryAfterSeconds };
    }
    throw error;
  }
  return saveConnection(db, queue, networks, accountId, network, connection);
}

/**
 * Saves a connection the network accepted, for every way of connecting. In one transaction: the account's row
 * is written (the same row when this network account was connected before), its sign-in is stored encrypted
 * with the date it ends, and its posts on hold whose time is still ahead are scheduled again, each with its job.
 * `reconnecting`: the social account the person asked to reconnect; a different network account is refused.
 */
/**
 * A reconnect refused because the person signed in on the network as someone else. A network that keeps one live
 * sign-in per person for an app (X) has just ended the one Builtiz stored for that someone else, if the person has
 * them connected here: the new sign-in is saved onto that account, under its row lock, so it keeps posting. On such a
 * network a sign-in kept nowhere is ended there: Builtiz keeps no sign-in nobody chose. Elsewhere (Mastodon, LinkedIn)
 * nothing changes, as before: whether ending the new sign-in would also end a stored one there is not known.
 */
/** Internal, never shown: a post's check could not read its account (no sign-in). A reconnect reads it again. */
export const UNREADABLE = 'The account could not be read: it has no sign-in.';

function permissionReceiptOf(connection: Connection) {
  const capabilities = SOCIAL_VERIFIED_CAPABILITIES.filter((one) => connection.verifiedCapabilities?.includes(one));
  return capabilities.length > 0 ? sql`jsonb_build_object('checkedAt', now(), 'capabilities', ${JSON.stringify(capabilities)}::jsonb)` : null;
}

async function keepOtherSignIn(db: Database, networks: Networks, accountId: string, network: Network, connection: Connection): Promise<void> {
  const { keys } = networks;
  const connector = networks.connectors[network];
  // A network that makes a new sign-in at every connect (Discord's webhook, in the other channel): nobody chose it.
  if (connector.rules.newSignInEachConnect) {
    await connector.signOut(connection.account, connection.secrets, networks.base).catch(() => undefined);
    return;
  }
  // Only a network that keeps one live sign-in per person for an app (X): elsewhere the stored one still works.
  if (!keys || !connector.rules.oneSignInPerPerson) return;
  const kept = await inTransaction(db, async ({ db: tx }) => {
    // The order markNeedsReconnecting locks in: the account, then its sign-in. Its state is read again under the lock.
    const [other] = await tx
      .select()
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), eq(socialAccounts.networkAccountId, connection.account.networkAccountId), eq(socialAccounts.status, 'connected')))
      .for('update');
    if (!other) return false;
    const [stored] = await tx.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, other.id)).for('update');
    if (!stored) return false;
    await tx
      .update(socialAccountSecrets)
      .set({ secrets: await sealSignIn(tx, keys, JSON.stringify(connection.secrets), other.id), renewedAt: sql`now()` })
      .where(eq(socialAccountSecrets.socialAccountId, other.id));
    await tx.update(socialAccounts).set({ permissionReceipt: permissionReceiptOf(connection) }).where(eq(socialAccounts.id, other.id));
    return true;
  });
  // Kept nowhere: ended at the network, so Builtiz holds no sign-in nobody chose.
  if (!kept) await connector.signOut(connection.account, connection.secrets, networks.base).catch(() => undefined);
}

export interface ReconnectAttempt {
  id: string;
  startedAt: Date;
  repairOnly: boolean;
}

/** Only a deliberate new attempt can connect again after Disconnect. Both times come from Postgres. */
export function reconnectProblem(attempt: ReconnectAttempt, row: Pick<SocialAccountRow, 'status' | 'disconnectedAt'> | undefined) {
  if (!row || row.status === 'disconnected') {
    if (attempt.repairOnly) return 'not_offered' as const;
    if (!row || (row.disconnectedAt && row.disconnectedAt > attempt.startedAt)) return 'connection_changed' as const;
  }
  return null;
}

export async function saveConnection(
  db: Database,
  queue: Pick<Queue, 'schedulePublish' | 'scheduleCheck'>,
  networks: Networks,
  accountId: string,
  network: Network,
  connection: Connection,
  reconnecting?: SocialAccountRow,
  attempt?: ReconnectAttempt | { id: null; startedAt: Date },
): Promise<ConnectResult> {
  const { keys } = networks;
  if (!keys) return { kind: 'turned_off' };
  const { account, secrets, signInEndsAt } = connection;
  const textMax = connection.textMax ?? null;
  // A network whose account ID Builtiz keeps only as a one-way code once it forgets the account (YouTube): connecting the
  // same account again finds it by that code, as an account the network moved, so its waiting posts are found again.
  const forgets = networks.connectors[network].rules.profileDays !== undefined;
  // Read here for the event only; the write finds it again under the rows' locks, as a Disconnect or the sweep may
  // code the ID between the two.
  const forgottenBefore = forgets ? await findForgotten(db, keys, accountId, network, account.networkAccountId) : undefined;
  const isForgotten = reconnecting !== undefined && forgets && isForgottenAs(keys, accountId, account.networkAccountId, reconnecting.networkAccountId);
  if (reconnecting && reconnecting.networkAccountId !== account.networkAccountId && !isForgotten) {
    await keepOtherSignIn(db, networks, accountId, network, connection);
    return { kind: 'refused', problem: 'other_account' };
  }
  // Whether this network account was here before (a reconnect, or connecting it again), for the event sent once the
  // connect has committed. Read before the transaction, so analytics adds nothing inside it.
  const [before] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), inArray(socialAccounts.networkAccountId, [account.networkAccountId, ...[connection.movedFrom ?? forgottenBefore].filter((id): id is string => id !== undefined)])));
  const write = () => inTransaction(db, async ({ db: tx, executor }) => {
    // A reconnect can still help settle an earlier send, but cannot resume a paused queue.
    const resume = await mayPublish(tx, accountId);
    // A disconnect may have committed during the network exchange. Keep this row locked
    // until the save finishes. A fresh Connect again still uses the original profile id.
    if (attempt?.id) {
      const [existing] = await tx.select({ status: socialAccounts.status, disconnectedAt: socialAccounts.disconnectedAt })
        .from(socialAccounts).where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network),
          eq(socialAccounts.id, attempt.id))).for('update');
      const problem = reconnectProblem(attempt, existing);
      if (problem) return { kind: 'unavailable' as const, problem };
    }
    // Take the owner's Telegram lock before any moved chat or plan locks, including on a reconnect.
    if (network === 'telegram') {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('telegram-connect'), hashtext(${accountId}))`);
    }
    // The account kept under its raw ID and the account's forgotten ones, locked: a Disconnect or the sweep coding the
    // raw ID meanwhile is waited for, and the row is then found by its code, never made twice.
    const forgotten = forgets ? await findForgotten(tx, keys, accountId, network, account.networkAccountId, true) : undefined;
    const movedFrom = connection.movedFrom ?? forgotten;
    // The network moved the account to a new id: the account kept here under the old one is moved with it, under its
    // row lock, so it keeps its posts and is never doubled.
    let renamed: { id: string; from: string } | undefined;
    if (movedFrom) {
      const [old] = await tx
        .select({ id: socialAccounts.id, disconnectedAt: socialAccounts.disconnectedAt })
        .from(socialAccounts)
        .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), eq(socialAccounts.networkAccountId, movedFrom)))
        .for('update');
      const [taken] = await tx
        .select({ id: socialAccounts.id, disconnectedAt: socialAccounts.disconnectedAt })
        .from(socialAccounts)
        .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), eq(socialAccounts.networkAccountId, account.networkAccountId)))
        .for('update');
      // Check both locked identities before restoring a forgotten ID or moving held posts.
      if (attempt && [old, taken].some(row => row?.disconnectedAt && row.disconnectedAt > attempt.startedAt)) {
        return { kind: 'unavailable' as const, problem: 'connection_changed' as const };
      }
      if (old && !taken) {
        await tx.update(socialAccounts).set({ networkAccountId: account.networkAccountId }).where(eq(socialAccounts.id, old.id));
        // Only a forgotten account's code goes back on a refusal; a move the network reported (Telegram) stays.
        if (!connection.movedFrom) renamed = { id: old.id, from: movedFrom };
      }
      if (old && taken) {
        // The new id is already another account here (connected on its own): the two are one. The old one's posts that
        // are not settled move to it (a draft already going there keeps its own post): waiting, being sent, or
        // checking. The old one is disconnected, so a reconnect of either ends with one connected account and no post
        // left on the other. A send in flight records its outcome on the post wherever it now is; one that finds the
        // chat moved answers not_sent (the old account is no longer connected), and goes again from the new one.
        await holdScheduled(tx, old.id, 'needs_reconnecting');
        await tx.execute(sql`
          update posts set social_account_id = ${taken.id}
          where posts.social_account_id = ${old.id}
            and (posts.status in ('publishing', 'unconfirmed') or (posts.status = 'on_hold' and posts.problem is distinct from 'needs_plan'))
            and not exists (select 1 from posts other where other.draft_id = posts.draft_id and other.social_account_id = ${taken.id} and other.status <> 'canceled')`);
        // A forgotten account's code is freed for the account that stays, so its own Disconnect keeps the real code.
        await tx.update(socialAccounts).set({ status: 'disconnected', problem: null, permissionReceipt: null, disconnectedAt: sql`now()`, ...(forgotten ? { networkAccountId: `${FORGOTTEN}${randomUUID()}` } : {}) }).where(eq(socialAccounts.id, old.id));
        // Its sign-in is deleted and not ended at the network: the person just signed in to the same account there, and
        // on Google one revoke ends every token of that grant, the new connection's too.
        await tx.delete(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, old.id));
      }
    }
    // The plan's social accounts on this network (billing on): counted under the plan lock, so two connects at once
    // cannot both take the last one. A reconnect of an account still here is not a new one, and is never refused.
    const refusal = await planRefusesConnect(tx, networks, accountId, network, account.networkAccountId);
    if (refusal) {
      // Refused: the account keeps the ID it had (a forgotten one its code, so the raw ID is never left behind).
      if (renamed) await tx.update(socialAccounts).set({ networkAccountId: renamed.from }).where(eq(socialAccounts.id, renamed.id));
      return { kind: 'refused' as const, problem: refusal };
    }
    const values = {
      handle: account.handle,
      name: account.name,
      avatarUrl: account.avatarUrl ?? null,
      senderName: account.senderName ?? null,
      serverUrl: account.serverUrl,
      discordGuildId: network === 'discord' ? connection.discordGuildId ?? null : null,
      status: 'connected' as const,
      problem: null,
      disconnectedAt: null,
      signInEndsAt,
      signInReminder: null,
      permissionReceipt: permissionReceiptOf(connection),
      textMax,
      profileReadAt: sql`now()`,
    };
    // An account whose sign-in was found to end (a private Threads profile) keeps an end, the new one; otherwise as said.
    const possible = signInEndsAt === null && connection.possibleSignInEndsAt ? connection.possibleSignInEndsAt.toISOString() : null;
    // The transaction may have started before another chat became visible. Serialize new Telegram
    // connections per owner and append even on a millisecond tie. Reconnects keep their original place.
    const createdAt = network === 'telegram' ? sql`greatest(clock_timestamp(), (
      select max(created_at) + interval '1 millisecond' from social_accounts
      where account_id = ${accountId} and network = 'telegram'
    ))` : sql`now()`;
    const [row] = await tx
      .insert(socialAccounts)
      .values({ accountId, network, networkAccountId: account.networkAccountId, createdAt, ...values })
      .onConflictDoUpdate({
        target: [socialAccounts.accountId, socialAccounts.network, socialAccounts.networkAccountId],
        // The profile of a generic Connect is known only after the network replies. Check the actual
        // conflict row while holding its lock, including if Disconnect committed during the exchange.
        ...(attempt ? { setWhere: sql`${socialAccounts.disconnectedAt} is null or ${socialAccounts.disconnectedAt} <= ${attempt.startedAt.toISOString()}::timestamptz` } : {}),
        // "Connected since" starts again only when the account was disconnected in between.
        set: {
          ...values,
          // A reconnect and an earlier picture read can land in the same millisecond, even with the same address.
          profileReadAt: sql`greatest(now(), ${socialAccounts.profileReadAt} + interval '1 millisecond')`,
          // A name the person gave (a Discord channel's) stays when the network names nothing at a reconnect.
          ...(networks.connectors[network].rules.namedByPerson && account.name === '' ? { name: sql`${socialAccounts.name}` } : {}),
          ...(possible ? { signInEndsAt: sql`case when ${socialAccounts.signInEndsAt} is not null then ${possible}::timestamptz else null end` } : {}),
          connectedAt: sql`case when ${socialAccounts.status} = 'disconnected' then now() else ${socialAccounts.connectedAt} end`,
        },
      })
      .returning();
    if (!row && attempt) return { kind: 'unavailable' as const, problem: 'connection_changed' as const };
    if (!row) throw new Error('The social account could not be saved.');
    // The sign-in this one replaces, where the network made a new one at this connect (Discord's webhook): ended at
    // the network once this commits, so nothing of Builtiz's is left there.
    const [replaced] = networks.connectors[network].rules.newSignInEachConnect
      ? await tx.select({ secrets: socialAccountSecrets.secrets }).from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, row.id)).for('update')
      : [];
    const encrypted = await sealSignIn(tx, keys, JSON.stringify(secrets), row.id);
    await tx
      .insert(socialAccountSecrets)
      .values({ socialAccountId: row.id, secrets: encrypted })
      .onConflictDoUpdate({ target: socialAccountSecrets.socialAccountId, set: { secrets: encrypted, renewedAt: sql`now()` } });
    // Posts on hold whose time is still ahead post at their time. Those whose time passed wait for the person:
    // Builtiz never posts at a moment the person did not choose.
    const again = !resume ? [] : await tx
      .update(posts)
      .set({ status: 'scheduled', problem: null, notBefore: null })
      // A post held because the plan did not cover it waits for the person (Schedule again) or, held ahead of its time,
      // for the plan (`releasePlanHolds`): never for a reconnect.
      // Nor one Builtiz paused after a restore: only the person's "Post as planned" sends it (posts.ts).
      .where(and(eq(posts.socialAccountId, row.id), eq(posts.status, 'on_hold'), notPlanHold, sql`${posts.problem} is distinct from 'posting_paused'`, sql`${posts.publishAt} > now()`))
      .returning({ id: posts.id, publishAt: posts.publishAt });
    for (const post of again) await queue.schedulePublish(post.id, row.id, post.publishAt, executor);
    // A post left waiting for the person only because its account could not be read (disconnected, a sign-in that
    // ended) is read again now that it can be: settled by the network where it can say, the person asked only if not.
    // One the network itself could not settle (more posts than it reads) stays with the person.
    if (networks.connectors[network].rules.check !== 'none') {
      const waiting = await tx
        .update(posts)
        .set({ problem: null, lastError: null, requeuedAt: sql`now()` })
        .where(and(eq(posts.socialAccountId, row.id), eq(posts.status, 'unconfirmed'), eq(posts.problem, 'unclear'), eq(posts.lastError, UNREADABLE)))
        .returning({ id: posts.id });
      for (const post of waiting) await queue.scheduleCheck(post.id, new Date(), executor);
    }
    const [held] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(posts)
      // TikTok needs consent in the composer. Leave it for individual review.
      .where(and(eq(posts.socialAccountId, row.id), eq(posts.status, 'on_hold'), ne(posts.network, 'tiktok'), inArray(posts.problem, [...MISSED_HOLD_PROBLEMS]), lte(posts.publishAt, sql`now()`)));
    const nextAt = again.map((post) => post.publishAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    return { kind: 'connected' as const, row, scheduledAgain: again.length, nextAt, stillOnHold: held?.total ?? 0, replaced: replaced?.secrets };
  });
  let result: Awaited<ReturnType<typeof write>>;
  try {
    result = await write();
  } catch (error) {
    // A move raced a connect of the new id, which took it first: written again, now as the case where both are here.
    if ((!connection.movedFrom && !forgets) || !isUniqueBreak(error, 'social_accounts_account_network_idx')) throw error;
    result = await write();
  }
  if (result.kind === 'refused' || result.kind === 'unavailable') {
    // Nothing was saved: the sign-in the network gave is ended there, so Builtiz keeps none nobody can use.
    await networks.connectors[network].signOut(account, secrets, networks.base).catch(() => console.log(networkFailureLine({ kind: 'refused_sign_out', network })));
    return result;
  }
  if (result.replaced) await endReplacedSignIn(db, networks, result.row, result.replaced, secrets);
  const at = new Date();
  afterCommit(() => sendEvent(db, accountId, 'social_account_connected', { network, reconnected: before !== undefined }, { seed: `${result.row.id}:${seedTime(at)}`, at }));
  refreshNetworksConnected(db, accountId);
  const { replaced: _replaced, ...answer } = result;
  return answer;
}

/** Ends at the network a sign-in a reconnect replaced (Discord's earlier webhook), unless it is the same one. */
async function endReplacedSignIn(db: Database, networks: Networks, row: SocialAccountRow, stored: string, now: Secrets): Promise<void> {
  try {
    const earlier = JSON.parse(networks.keys!.decrypt(stored, boundTo(row.id))) as Secrets;
    if (JSON.stringify(earlier) === JSON.stringify(now)) return;
    await networks.connectors[row.network].signOut(asNetworkAccount(row), earlier, await contextFor(db, networks, row));
  } catch {
    // An earlier sign-in that cannot be read or ended stays where it was; the new one is saved either way.
  }
}

/** The most characters of a name the person gives an account (a Discord channel). */
export const ACCOUNT_NAME_MAX = 60;

/**
 * Names an account on a network that names nothing itself (`namedByPerson`, Discord). The same call twice is the
 * same name. Answers the row, or not found for an id that is not the account's or a network that names its accounts.
 */
export async function nameAccount(db: Database, networks: Networks, accountId: string, id: string, name: string): Promise<SocialAccountRow | undefined> {
  const named = (Object.keys(networks.connectors) as Network[]).filter((network) => networks.connectors[network].rules.namedByPerson);
  const privateTelegram = and(eq(socialAccounts.network, 'telegram'), eq(socialAccounts.handle, ''), ne(socialAccounts.status, 'disconnected'));
  const [row] = await db
    .update(socialAccounts)
    .set({
      name: sql`case when ${socialAccounts.network} = 'telegram' then ${socialAccounts.name} else ${name} end`,
      telegramLabel: sql`case when ${socialAccounts.network} = 'telegram' then ${name} else ${socialAccounts.telegramLabel} end`,
    })
    .where(and(eq(socialAccounts.id, id), eq(socialAccounts.accountId, accountId), or(inArray(socialAccounts.network, named), privateTelegram)))
    .returning();
  return row;
}

/**
 * Disconnect: the stored sign-in is deleted, the account's scheduled posts go on hold (they are kept, and
 * connecting the same account again schedules them), and the network is asked to end the sign-in too.
 */
export async function disconnect(db: Database, networks: Networks, accountId: string, id: string): Promise<{ kind: 'done'; onHold: number; accessEnded: boolean } | { kind: 'not_found' }> {
  const result = await inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx
      .update(socialAccounts)
      .set({ status: 'disconnected', problem: null, permissionReceipt: null, discordGuildId: null, disconnectedAt: sql`now()` })
      .where(and(eq(socialAccounts.id, id), eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')))
      .returning();
    if (!row) return undefined;
    // A network that lets Builtiz keep the account's details only while it may read them (YouTube): deleted at once,
    // the ID too, kept only as a one-way code, so connecting the same channel again finds the posts that wait for it.
    if (networks.connectors[row.network].rules.profileDays !== undefined) {
      const kept = row.networkAccountId.startsWith(FORGOTTEN) ? row.networkAccountId : await freeCodeFor(tx, networks.keys, row.accountId, row.network, row.networkAccountId);
      await tx.update(socialAccounts).set({ name: '', handle: '', avatarUrl: null, networkAccountId: kept }).where(eq(socialAccounts.id, id));
    }
    const [stored] = await tx.delete(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id)).returning({ secrets: socialAccountSecrets.secrets });
    const held = await holdScheduled(tx, id, 'disconnected');
    return { row, stored: stored?.secrets, onHold: held.length, held };
  });
  if (!result) return { kind: 'not_found' };
  const at = result.row.disconnectedAt ?? new Date();
  afterCommit(() => {
    sendEvent(db, accountId, 'social_account_disconnected', { network: result.row.network }, { seed: `${id}:${seedTime(at)}`, at });
    reportHeld(db, result.held, 'disconnected');
  });
  refreshNetworksConnected(db, accountId);
  // Whether the network ended Builtiz's access: when it did not (a revoke still failing), the answer says so, and the
  // person is pointed to the network's own page to remove Builtiz there (no stored sign-in: nothing was left to end).
  const accessEnded = result.stored ? await signOutAtNetwork(db, networks, result.row, result.stored) : true;
  return { kind: 'done', onHold: result.onHold, accessEnded };
}

/**
 * Asks the network to end a sign-in whose stored copy Builtiz has already deleted (Disconnect, and deleting an
 * account). A connector asks again itself where the network may only be busy (YouTube, Discord). A failure is logged
 * and reported, so the team sees a sign-in left open at a network. Answers whether the network was asked without an
 * error. Its answer changes nothing here: the sign-in is no longer stored at Builtiz either way.
 */
export async function signOutAtNetwork(db: Database, networks: Networks, row: SocialAccountRow, stored: string): Promise<boolean> {
  if (!networks.keys) return false;
  try {
    const secrets = JSON.parse(networks.keys.decrypt(stored, boundTo(row.id))) as Secrets;
    await networks.connectors[row.network].signOut(asNetworkAccount(row), secrets, await contextFor(db, networks, row));
    return true;
  } catch (error) {
    console.error(networkFailureLine({ kind: 'sign_out_failed', network: row.network }));
    reportError(error, { where: 'api', route: 'sign-out-at-network', network: row.network });
    return false;
  }
}

/** Not a post held for a plan: a reconnect never releases those. */
const notPlanHold = or(isNull(posts.problem), ne(posts.problem, 'needs_plan'));

/**
 * Whether the person's plan refuses connecting this network account (billing on): X on a plan with no X
 * (`needs_plan`), or a new social account past the plan's accounts on the network (`plan_accounts_used`). A network
 * account that is here and not disconnected is a reconnect, never refused. `networkAccountId` left out (a start on the
 * network's page, before Builtiz knows who signs in): asked as a new account. Takes the plan lock.
 */
export async function planRefusesConnect(
  tx: TxDatabase,
  networks: Networks,
  accountId: string,
  network: Network,
  networkAccountId?: string,
): Promise<'needs_plan' | 'plan_accounts_used' | undefined> {
  const plan = networks.billing ? await networks.billing.planOf(tx, accountId) : null;
  if (!plan) return undefined;
  // This network account's own row first, locked for the write the connect makes to it, before the plan's lock:
  // Schedule and Undo hold an account's row shared and then take the plan's lock, so a connect that took the plan's
  // lock and then waited for that row would wait on them while they waited on it.
  const mine = async () => {
    if (networkAccountId === undefined) return undefined;
    const [row] = await tx
      .select({ id: socialAccounts.id, status: socialAccounts.status })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), eq(socialAccounts.networkAccountId, networkAccountId)))
      .for('update');
    return row;
  };
  // A reconnect keeps the account it had; what it may post is the plan's to say when it posts.
  const first = await mine();
  if (first && first.status !== 'disconnected') return undefined;
  // A reconnect of a disconnected account then writes its posts on hold and its posts waiting to be checked
  // (`saveConnection`): their rows are locked now, before the plan's lock, as Update post locks every live post of a
  // draft and then takes the plan's. Taking them after would wait on an Update post that waits on this connect's plan
  // lock (`lockPlan` holds the order).
  if (first) await tx.select({ id: posts.id }).from(posts).where(and(eq(posts.socialAccountId, first.id), inArray(posts.status, ['on_hold', 'unconfirmed']))).orderBy(asc(posts.id)).for('update');
  if (network === 'x' && plan.limits.xPostsPerMonth === 0) return 'needs_plan';
  await lockPlan(tx, accountId);
  // The plan read again under its lock: a change of plan written meanwhile (a smaller one) decides, as at Schedule.
  const current = await networks.billing!.planOf(tx, accountId);
  if (!current) return undefined;
  if (network === 'x' && current.limits.xPostsPerMonth === 0) return 'needs_plan';
  // Asked again under the plan's lock: the same account connected meanwhile (a second tab) is a reconnect now.
  const again = await mine();
  if (again && again.status !== 'disconnected') return undefined;
  const [here] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), ne(socialAccounts.status, 'disconnected')));
  return (here?.total ?? 0) >= current.limits.socialAccountsPerNetwork ? 'plan_accounts_used' : undefined;
}


/**
 * The plan covers the person's X posts again (a plan chosen, a payment made; called by the billing job, pull request
 * 2): posts held for a plan whose time is still ahead are scheduled again,
 * each with its job, on accounts that can post. Held for a plan, still ahead, on an account that needs reconnecting
 * or was disconnected, a post now waits for that instead, so the reconnect schedules it. One whose time passed waits
 * for the person, as after a reconnect, and keeps its plan reason. Each is asked again when it is claimed, so a post
 * past the new plan's count is held again then. Answers the posts scheduled again.
 *
 * The social accounts' rows are read shared first, so a reconnect or a disconnect cannot change one between this
 * read and the writes; then the posts' rows. The order a reconnect takes (`planRefusesConnect`): accounts, then posts.
 */
export async function releasePlanHolds(db: Database, queue: Pick<Queue, 'schedulePublish'>, accountId: string): Promise<number> {
  return inTransaction(db, async ({ db: tx, executor }) => {
    if (!(await mayPublish(tx, accountId))) return 0;
    return releasePlanHoldsIn(tx, executor, queue, accountId);
  });
}

/**
 * `releasePlanHolds` inside a caller's transaction. The billing job's settle calls it under the plan's lock with the
 * posts' rows already locked, so it reads the social accounts without waiting (`noWait`): a reconnect holding one
 * ends that try at once (`55P03`), and the job tries again, never one of two that wait on each other.
 */
export async function releasePlanHoldsIn(
  tx: TxDatabase,
  executor: SqlExecutor,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  options: {
    /** Only these posts (the ones the plan in force covers). Left out: every hold for a plan. */
    only?: readonly string[];
    noWait?: boolean;
    /** Filled with the id of each post whose hold changed: sent back to waiting, or left waiting for its social account. */
    changed?: string[];
  } = {},
): Promise<number> {
  const { only, noWait = false } = options;
  if (only && only.length === 0) return 0;
  const ahead = sql`${posts.publishAt} > now()`;
  const heldHere = and(eq(posts.accountId, accountId), eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'), ahead, only ? inArray(posts.id, [...only]) : undefined);
  const places = await tx
    .select({ id: socialAccounts.id, status: socialAccounts.status, problem: socialAccounts.problem })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), sql`exists (select 1 from ${posts} where ${posts.socialAccountId} = ${socialAccounts.id} and ${heldHere})`))
    .orderBy(asc(socialAccounts.id))
    .for('share', noWait ? { noWait: true } : {});
  const placeOf = new Map(places.map((place) => [place.id, place]));
  const held = await tx
    .select({ id: posts.id, socialAccountId: posts.socialAccountId })
    .from(posts)
    .where(and(heldHere, isNotNull(posts.socialAccountId)))
    .orderBy(asc(posts.id))
    .for('update', noWait ? { noWait: true } : {});
  let again = 0;
  for (const post of held) {
    const place = placeOf.get(post.socialAccountId!);
    if (!place) continue;
    if (place.status !== 'connected') {
      const waitsFor: Problem = place.status === 'disconnected' ? 'disconnected' : place.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting';
      const moved = await tx.update(posts).set({ problem: waitsFor }).where(and(eq(posts.id, post.id), eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'), ahead)).returning({ id: posts.id });
      if (moved.length > 0) options.changed?.push(post.id);
      continue;
    }
    const [back] = await tx
      .update(posts)
      .set({ status: 'scheduled', problem: null, notBefore: null })
      .where(and(eq(posts.id, post.id), eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'), sql`${posts.publishAt} > now()`))
      .returning({ id: posts.id, publishAt: posts.publishAt });
    if (!back) continue;
    await queue.schedulePublish(back.id, post.socialAccountId!, back.publishAt, executor);
    options.changed?.push(back.id);
    again += 1;
  }
  return again;
}

/** A post put on hold, as the event about it needs it. */
interface HeldPost {
  id: string;
  accountId: string;
  network: SocialNetwork;
  at: Date;
}

/** Puts a social account's scheduled posts on hold. A post the worker has already claimed is left to the worker. */
async function holdScheduled(tx: TxDatabase, socialAccountId: string, problem: Problem): Promise<HeldPost[]> {
  const held = await tx
    .update(posts)
    .set({ status: 'on_hold', problem })
    .where(and(eq(posts.socialAccountId, socialAccountId), eq(posts.status, 'scheduled')))
    .returning({ id: posts.id, accountId: posts.accountId, network: posts.network, at: sql<Date>`now()` });
  return held.map((post) => ({ ...post, network: post.network as SocialNetwork, at: new Date(post.at) }));
}

/** `post_on_hold` for each post a change put on hold, once that change has committed. */
function reportHeld(db: Database, held: HeldPost[], reason: Problem): void {
  for (const post of held) {
    sendEvent(db, post.accountId, 'post_on_hold', { post_id: post.id, network: post.network, reason }, { seed: `${post.id}:${seedTime(post.at)}`, at: post.at });
  }
}

/** An account's own reason for a reconnect: its link moved to a place the person did not choose. Never a post's. */
export const PLACE_MOVED = 'place_moved';

/**
 * The network refused our sign-in for good: the account needs reconnecting, and its scheduled posts go on
 * hold now, so the person sees all of them at once instead of one at each post's time.
 */
export async function markNeedsReconnecting(
  db: Database,
  socialAccountId: string,
  problem: Extract<Problem, 'needs_reconnecting' | 'account_cannot_post'>,
  /** The sign-in the network refused. When the stored one is no longer it, the person reconnected meanwhile: nothing is marked. */
  refused?: { secrets: Secrets; keys: TokenKeys } | { encryptedSecrets: string },
  /** Told after the change is saved, only when the account went from connected to needing a reconnect. */
  onMarked?: (socialAccountId: string) => void,
  /** Only while the sign-in's end date has passed: a reconnect that set a new one meanwhile is left alone. */
  onlyIfLapsed = false,
  /**
   * Why, when it is not what `problem` says: `place_moved`, the account's link now posts where the person did not
   * choose (a Discord webhook moved to another channel). Kept on the account for its email; its posts wait as `problem`.
   */
  why?: typeof PLACE_MOVED,
  /** Only while the stored sign-in is still under this key's name: a reconnect that stored a new one meanwhile is left alone. */
  onlyStoredUnder?: string,
): Promise<boolean> {
  const result = await inTransaction(db, async ({ db: tx }) => {
    // The social account's row first, then its sign-in: the same order as connect and disconnect, so the
    // three can never wait on each other in a circle.
    await tx.select({ id: socialAccounts.id }).from(socialAccounts).where(eq(socialAccounts.id, socialAccountId)).for('update');
    if (refused) {
      const [stored] = await tx.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, socialAccountId)).for('update');
      const replaced = 'encryptedSecrets' in refused
        ? stored?.secrets !== refused.encryptedSecrets
        : stored && readStored(refused.keys, socialAccountId, stored.secrets) !== JSON.stringify(refused.secrets);
      if (replaced) return 'replaced' as const;
    }
    if (onlyStoredUnder !== undefined) {
      const [stored] = await tx.select({ secrets: socialAccountSecrets.secrets }).from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, socialAccountId)).for('update');
      if (!stored?.secrets.startsWith(`${onlyStoredUnder}.`)) return 'replaced' as const;
    }
    const [row] = await tx
      .update(socialAccounts)
      .set({ status: 'needs_reconnecting', problem: why ?? problem, permissionReceipt: null })
      .where(and(eq(socialAccounts.id, socialAccountId), eq(socialAccounts.status, 'connected'), onlyIfLapsed ? lte(socialAccounts.signInEndsAt, sql`now()`) : undefined))
      .returning({ id: socialAccounts.id, accountId: socialAccounts.accountId, network: socialAccounts.network, at: sql<Date>`now()` });
    if (!row) return 'already' as const;
    const held = await holdScheduled(tx, socialAccountId, problem);
    return { row: { ...row, at: new Date(row.at) }, held };
  });
  if (typeof result === 'object') {
    const { row, held } = result;
    afterCommit(() => {
      sendEvent(db, row.accountId, 'social_account_needs_reconnecting', { network: row.network, reason: problem }, { seed: `${row.id}:${seedTime(row.at)}`, at: row.at });
      reportHeld(db, held, problem);
    });
    try {
      onMarked?.(socialAccountId);
    } catch {
      // Telling the owner is extra: it never undoes or fails the change.
    }
  }
  return result !== 'replaced';
}

/** What is logged and reported when the keys cannot read a stored sign-in. Never a value. */
const UNREAD_BY_KEYS = 'A stored sign-in could not be read with the keys in TOKEN_KEYS. Nothing was sent and no social account was changed. Check that TOKEN_KEYS on the API and the worker hold the same keys, the key it was stored with among them.';

/** Whether a stored sign-in names a key that is loaded, as SQL. The ids are checked at start (`KEY_ID`): letters, digits, `_` and `-`. */
function heldKey(keys: TokenKeys) {
  return or(...keys.ids().map((id) => sql`starts_with(${socialAccountSecrets.secrets}, ${`${id}.`})`)) ?? sql`false`;
}

/** How many other stored sign-ins under the same key are tried, to tell a damaged row from a wrong key. */
const SAME_KEY_SAMPLE = 5;

/**
 * Why a stored sign-in cannot be read, as the error to throw (15 Dec 2026; every such row used to mark its account).
 * - Its key is not in TOKEN_KEYS, or no other sign-in stored under that key reads either: the keys are wrong or one
 *   is missing. `KeysCannotRead`: nothing is marked, since this reads the same for every account at once and the
 *   person can do nothing about it.
 * - Another sign-in stored under the same key reads: the key is right and this one row was changed or damaged. It
 *   will never read again, and only the person can mend it: `SignInEnded`, as when the network ends a sign-in.
 */
async function unreadableAs(tx: Database | TxDatabase, keys: TokenKeys, socialAccountId: string, stored: string): Promise<KeysCannotRead | SignInEnded> {
  return (await unreadableBecause(tx, keys, socialAccountId, stored)) === 'damaged'
    ? new SignInEnded('needs_reconnecting', 'the stored sign-in was changed and cannot be read')
    : new KeysCannotRead(UNREAD_BY_KEYS);
}

/**
 * Why a stored sign-in does not read: `damaged` (this one row; only its person can mend it) or `keys` (the setting;
 * no row is touched). The start check asks the same question (keys-check.ts), so a start and a post never disagree.
 * - The key it names is not loaded, or another key is on record under that name (key-records.ts): `keys`.
 * - Other sign-ins are stored under the same name: one of them reads, so the key is right and this row is `damaged`;
 *   none of the ones tried reads, so it is `keys`, even with the key on record: every row at once is never one row's
 *   own damage (a changed format, a bad restore).
 * - It is the only one under that name: `damaged` when the key is the one on record, since every service checked its
 *   keys against that record before it stored anything; `keys` with no record, when nothing can tell.
 */
export async function unreadableBecause(tx: Database | TxDatabase, keys: TokenKeys, socialAccountId: string, stored: string): Promise<'damaged' | 'keys'> {
  if (!keys.holds(stored)) return 'keys';
  const standing = await keyStanding(tx, keys, stored);
  if (standing === 'changed') return 'keys';
  const sameKey = await tx
    .select({ id: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
    .from(socialAccountSecrets)
    .where(and(ne(socialAccountSecrets.socialAccountId, socialAccountId), sql`starts_with(${socialAccountSecrets.secrets}, ${`${stored.split('.')[0]!}.`})`))
    .orderBy(desc(socialAccountSecrets.renewedAt))
    .limit(SAME_KEY_SAMPLE);
  if (sameKey.length > 0) return sameKey.some((other) => readStored(keys, other.id, other.secrets) !== undefined) ? 'damaged' : 'keys';
  return standing === 'recorded' ? 'damaged' : 'keys';
}

/** A stored sign-in as text, or undefined when it cannot be read (its key is gone from TOKEN_KEYS, or it was changed). */
function readStored(keys: TokenKeys, socialAccountId: string, stored: string): string | undefined {
  try {
    return JSON.stringify(JSON.parse(keys.decrypt(stored, boundTo(socialAccountId))));
  } catch {
    return undefined;
  }
}

/** The stored sign-in of a social account as it is, never renewed. Undefined when none is stored or it cannot be read. */
export async function readStoredSecrets(db: Database, networks: Networks, socialAccountId: string): Promise<Secrets | undefined> {
  if (!networks.keys) return undefined;
  const [stored] = await db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, socialAccountId));
  const readable = stored ? readStored(networks.keys, socialAccountId, stored.secrets) : undefined;
  return readable === undefined ? undefined : (JSON.parse(readable) as Secrets);
}

/** A social account by id, whoever's it is. For the publishing engine only, which works from a post's own row. */
export async function readForPosting(db: Database, socialAccountId: string): Promise<SocialAccountRow | undefined> {
  const [row] = await db.select().from(socialAccounts).where(eq(socialAccounts.id, socialAccountId));
  return row;
}

/**
 * Saves what a renewal answered, inside the transaction that locked the stored sign-in, and answers the new secrets.
 * A renewal that tells when the sign-in now ends writes that date, as a connect does; a date that changed clears the
 * reminder already sent, so the person is reminded before the new end, and the same date keeps it, so never twice.
 */
/**
 * Refuses, with nothing written and before any network is asked, when the key that would store a sign-in is not the
 * one on record under its name, has no record, or is not the newest key of the API or the worker (key-records.ts). The services check that at their start; this holds it for a script
 * that never made that check too, so no sign-in is ever stored that the right key would call damaged, and no
 * renewal is asked of a network only to be thrown away.
 */
/** May these keys store a sign-in now? A service that passed its start here goes by its key's record alone (keys-held.ts). */
export const mayStore = (tx: Database | TxDatabase, keys: TokenKeys): Promise<boolean> => mayStoreUnderNewest(tx, keys, passedStartHere(keys));

async function refuseStoringUnderAnotherKey(tx: TxDatabase, keys: TokenKeys): Promise<void> {
  if (!(await mayStore(tx, keys))) throw new KeyNotInUse(keys.ids()[0] ?? '');
}

/** A sign-in encrypted for storing, once `refuseStoringUnderAnotherKey` lets it. */
async function sealSignIn(tx: TxDatabase, keys: TokenKeys, text: string, socialAccountId: string): Promise<string> {
  await refuseStoringUnderAnotherKey(tx, keys);
  return keys.encrypt(text, boundTo(socialAccountId));
}

async function storeRenewal(tx: TxDatabase, keys: TokenKeys, socialAccountId: string, answer: Secrets | Renewal): Promise<Secrets> {
  const { secrets, signInEndsAt, profile } = renewalOf(answer);
  await tx
    .update(socialAccountSecrets)
    .set({ secrets: await sealSignIn(tx, keys, JSON.stringify(secrets), socialAccountId), renewedAt: sql`now()` })
    .where(eq(socialAccountSecrets.socialAccountId, socialAccountId));
  // Read again with the renewal (YouTube): the account shows its name and picture as they are now, read just now.
  if (profile) {
    await tx
      .update(socialAccounts)
      .set({ name: profile.name, handle: profile.handle, avatarUrl: profile.avatarUrl ?? null, profileReadAt: sql`now()` })
      .where(eq(socialAccounts.id, socialAccountId));
  }
  if (signInEndsAt !== undefined) {
    const ends = signInEndsAt === null ? null : signInEndsAt.toISOString();
    await tx
      .update(socialAccounts)
      .set({
        signInEndsAt,
        signInReminder: sql`case when ${socialAccounts.signInEndsAt} is not distinct from ${ends}::timestamptz then ${socialAccounts.signInReminder} else null end`,
      })
      .where(eq(socialAccounts.id, socialAccountId));
  }
  return secrets;
}

/**
 * The account's sign-in, renewed first when it is about to end (or when `after` names a pass the network
 * just refused as ended). One renewal at a time per account: the rows are locked, read again, renewed and
 * saved before anyone uses it, so a pass that the network replaced is never lost to a race.
 * Throws `SignInEnded` when the network refuses the renewal for good; answers undefined when no sign-in is stored. A
 * renewal ahead of time that the connector puts off (`RenewalDeferred`) answers the sign-in as it is, which still works.
 * A caller with an earlier snapshot can supply a row condition checked while the account is locked.
 */
export async function freshSecrets(db: Database, networks: Networks, row: SocialAccountRow, after?: Secrets, when?: SQL): Promise<Secrets | undefined> {
  const { keys } = networks;
  if (!keys) return undefined;
  const connector = networks.connectors[row.network];
  return inTransaction(db, async ({ db: tx }) => {
    // The social account's row first, then its sign-in, as everywhere: a renewal may write the account's end date.
    // `no key update`: it keeps out a refusal, a connect and a disconnect, but not a post or draft that names the
    // account, so a slow network never holds up a person's save.
    const [current] = await tx.select({ id: socialAccounts.id }).from(socialAccounts).where(and(eq(socialAccounts.id, row.id), when)).for('no key update');
    if (!current) return undefined;
    const [stored] = await tx.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, row.id)).for('update');
    if (!stored) return undefined;
    const readable = readStored(keys, row.id, stored.secrets);
    if (readable === undefined) throw await unreadableAs(tx, keys, row.id, stored.secrets);
    const secrets = JSON.parse(readable) as Secrets;
    const refusedIsStale = after !== undefined && JSON.stringify(after) !== JSON.stringify(secrets);
    if (refusedIsStale) return secrets;
    if (after === undefined && !connector.needsRefresh(secrets, networks.base.now())) return secrets;
    await refuseStoringUnderAnotherKey(tx, keys);
    const ctx = await contextFor(db, networks, row);
    let answer;
    try {
      answer = await connector.refresh(asNetworkAccount(row), secrets, ctx);
    } catch (error) {
      // Renewed ahead of time and the connector says the network only asked to wait while the sign-in still works
      // (`RenewalDeferred`): the post goes with it, and the renewal is tried again next time. Anything else, or a
      // renewal because the network just refused this sign-in, is said.
      if (after === undefined && error instanceof RenewalDeferred) {
        console.error(networkFailureLine({ kind: 'renewal_deferred', network: row.network }));
        return secrets;
      }
      throw error;
    }
    return storeRenewal(tx, keys, row.id, answer);
  });
}

/** The networks whose sign-in Builtiz renews itself. */
const QUIET_NETWORKS = (Object.keys(RULES) as Array<keyof typeof RULES>).filter((name): name is Network => name !== 'test' && RULES[name].renewal === 'builtiz');

/**
 * Sign-ins whose end date has passed (LinkedIn's, 60 days after the person signed in): the account needs
 * reconnecting and its scheduled posts go on hold now, before any of them is sent into a refusal. The owner is
 * told once, as for any sign-in the network refuses.
 */
export async function endLapsedSignIns(db: Database, networks: Networks, limit = 50): Promise<number> {
  const lapsed = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.status, 'connected'), lte(socialAccounts.signInEndsAt, sql`now()`)))
    .limit(limit);
  for (const { id } of lapsed) await markNeedsReconnecting(db, id, 'needs_reconnecting', undefined, networks.onNeedsReconnecting, true);
  return lapsed.length;
}

/**
 * How long a sign-in may go without being renewed before Builtiz renews it quietly. Bluesky's lasts 90 days. Under 30,
 * so a YouTube channel's name and picture, read again at each renewal, are read before they are 30 days old.
 */
const RENEW_AFTER_DAYS = 25;

function dueForQuietRenewal() {
  return and(
    eq(socialAccounts.status, 'connected'),
    // A network whose sign-in only the person can renew (LinkedIn) is never renewed here: it ends on its date.
    inArray(socialAccounts.network, QUIET_NETWORKS),
    or(
      sql`${socialAccountSecrets.renewedAt} < now() - make_interval(days => ${RENEW_AFTER_DAYS})`,
      // Details the network lets Builtiz keep only so long (YouTube), not read at the last renewals (the read
      // failed): read again from 25 days, at most once a day so a read that keeps failing never runs each sweep.
      PROFILE_DAYS.length > 0
        ? and(
            inArray(socialAccounts.network, PROFILE_DAYS.map((one) => one.network)),
            sql`${socialAccounts.profileReadAt} < now() - make_interval(days => ${RENEW_AFTER_DAYS})`,
            sql`${socialAccountSecrets.renewedAt} < now() - interval '1 day'`,
          )
        : undefined,
    ),
  );
}

/**
 * Renews sign-ins that were not renewed for 25 days (and, on a network whose details Builtiz keeps 30 days, any whose
 * details are that old), so an account a person posts to rarely never needs
 * reconnecting only because time passed. A refusal for good marks the account; any other failure waits for the next run.
 */
export async function renewQuietSignIns(db: Database, networks: Networks, limit = 20): Promise<{ renewed: number; ended: number; unread: number }> {
  if (!networks.keys) return { renewed: 0, ended: 0, unread: 0 };
  const due = await db
    .select({ id: socialAccounts.id, network: socialAccounts.network })
    .from(socialAccountSecrets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
    .where(dueForQuietRenewal())
    // Sign-ins stored under a key that is not loaded come last: they cannot be renewed until the key is back, and
    // must never fill the run in front of the ones that can.
    .orderBy(sql`case when ${heldKey(networks.keys)} then 0 else 1 end`, asc(socialAccountSecrets.renewedAt))
    .limit(limit);
  let renewed = 0;
  let ended = 0;
  let unread = 0;
  let notInUse = 0;
  for (const { id, network } of due) {
    let attemptedSignIn: string | undefined;
    try {
      const keys = networks.keys;
      await inTransaction(db, async ({ db: tx }) => {
        // The account's row first, then its sign-in (the order everywhere); one busy elsewhere waits for the next run.
        // Still connected once locked: an account marked meanwhile is not renewed.
        const [account] = await tx
          .select()
          .from(socialAccounts)
          .where(and(eq(socialAccounts.id, id), eq(socialAccounts.status, 'connected')))
          .for('no key update', { skipLocked: true });
        if (!account) return;
        // A renewal may have committed since the sweep picked its candidates. Check again while locking the sign-in.
        const [stored] = await tx
          .select({ secrets: socialAccountSecrets.secrets })
          .from(socialAccountSecrets)
          .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
          .where(and(eq(socialAccountSecrets.socialAccountId, id), dueForQuietRenewal()))
          .for('update', { of: socialAccountSecrets, skipLocked: true });
        if (!stored) return;
        attemptedSignIn = stored.secrets;
        const readable = readStored(keys, account.id, stored.secrets);
        if (readable === undefined) throw await unreadableAs(tx, keys, account.id, stored.secrets);
        const secrets = JSON.parse(readable) as Secrets;
        await refuseStoringUnderAnotherKey(tx, keys);
        await storeRenewal(tx, keys, account.id, await networks.connectors[account.network].refresh(asNetworkAccount(account), secrets, await contextFor(db, networks, account)));
        renewed += 1;
      });
    } catch (error) {
      // The keys cannot read this stored sign-in: a setting to put right, so its row is left exactly as it was (putting
      // it off a day would be a change made for a wrong setting). The others are still tried, and the count is
      // answered and recorded (`UNREAD_JOB`).
      if (error instanceof KeysCannotRead) {
        unread += 1;
        // This run's own newest key is not one to store with: a setting here, not a sign-in that cannot be read.
        if (error instanceof KeyNotInUse) notInUse += 1;
        continue;
      }
      if (attemptedSignIn === undefined) {
        console.error(networkFailureLine({ kind: 'quiet_renewal_unreadable', network }));
        continue;
      }
      // A reconnect can commit after rollback. Each sign-in save encrypts it anew, even with the same credentials.
      if (error instanceof SignInEnded) {
        if (await markNeedsReconnecting(db, id, error.problem, { encryptedSecrets: attemptedSignIn }, networks.onNeedsReconnecting, false, error.moved ? PLACE_MOVED : undefined)) ended += 1;
      } else {
        // Tried again tomorrow, so an account that keeps failing never stands in front of the others.
        // On a network whose details are read again from 25 days (`profileDays`), that pick runs once the sign-in is a day
        // old: the try is counted from now, or it would run at every sweep.
        const retryAt = networks.connectors[network].rules.profileDays !== undefined ? sql`now()` : sql`${socialAccountSecrets.renewedAt} + interval '1 day'`;
        const updated = await db.update(socialAccountSecrets).set({ renewedAt: retryAt })
          .where(and(eq(socialAccountSecrets.socialAccountId, id), eq(socialAccountSecrets.secrets, attemptedSignIn)))
          .returning({ id: socialAccountSecrets.socialAccountId });
        if (updated.length === 0) continue;
        console.error(networkFailureLine({ kind: 'quiet_renewal_failed', network }));
      }
    }
  }
  // The status check says so, with the way out, whichever key they are under (status.ts).
  if (unread > notInUse) await recordRun(db, UNREAD_JOB, SWEEP_SECONDS).catch(() => undefined);
  if (notInUse > 0) await recordRun(db, KEY_NOT_IN_USE_JOB, SWEEP_SECONDS).catch(() => undefined);
  return { renewed, ended, unread };
}

/** How many connected accounts have a sign-in stored under a key that is not in `TOKEN_KEYS`. The status check says so (status.ts). */
export async function countUnreadableByKey(db: Database, keys: TokenKeys): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(socialAccountSecrets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
    .where(and(eq(socialAccounts.status, 'connected'), not(heldKey(keys))));
  return row?.count ?? 0;
}

/**
 * The sweep's step: counts the connected accounts whose sign-in is under a key that is not in `TOKEN_KEYS`, whatever
 * is due, and while there are any leaves the record the status check reads (`UNREAD_JOB`, status.ts). With none it
 * writes nothing, so the status check stops saying so by itself. `found` hears the count first. Answers the count.
 */
export async function recordUnreadableByKey(db: Database, keys: TokenKeys, found?: (count: number) => void): Promise<number> {
  const unread = await countUnreadableByKey(db, keys);
  if (unread === 0) return 0;
  // Said before the write, so a write that fails does not take the count with it.
  found?.(unread);
  await recordRun(db, UNREAD_JOB, SWEEP_SECONDS);
  return unread;
}

/** The names of the keys, not in `TOKEN_KEYS`, that connected accounts' sign-ins are stored under. For a sentence to the operator. */
export async function unloadedKeyNames(db: Database, keys: TokenKeys): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: sql<string>`split_part(${socialAccountSecrets.secrets}, '.', 1)` })
    .from(socialAccountSecrets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
    .where(and(eq(socialAccounts.status, 'connected'), not(heldKey(keys))))
    .limit(10);
  return rows.map((row) => row.id).sort();
}

/**
 * The way out when a key was removed from `TOKEN_KEYS` before `rekey` ran and cannot be put back: every connected
 * account whose stored sign-in is under that key's name is asked to reconnect, and its posts wait for that. Only a
 * person runs it (`rekey --ask-to-reconnect <name>`), and names the lost key. Refused, with nothing changed: a name
 * that is in `TOKEN_KEYS`, since its sign-ins are not lost; and a name whose key on record is in `TOKEN_KEYS` under
 * another name (a mistyped name), since that key is at hand; and a name the API or the worker was last given
 * (keys-held.ts), or any name while one of them has not said its keys. That is the last start of each, refused or
 * not: an older copy a host still keeps running is not seen, so whether one does is the person's to know. No other
 * name is touched. An account that reconnected while this ran is left alone. Answers how many accounts were
 * asked.
 */
export async function askUnreadableToReconnect(db: Database, keys: TokenKeys, lostId: string, onMarked?: (socialAccountId: string) => void): Promise<number> {
  if (keys.ids().includes(lostId)) throw new Error(`The key "${lostId}" is in TOKEN_KEYS, so the sign-ins stored under it are not lost. If it reads none of them, take it out of TOKEN_KEYS first. Nothing was changed.`);
  // What each service was last given: a key one of them lists is not lost, wherever this is run from.
  const listed = await keysSaid(db);
  for (const service of KEY_SERVICES) {
    const ids = listed[service];
    if (!ids) throw new Error(`The ${SERVICE_NAME[service]} has not said which keys it was given. Start it with its TOKEN_KEYS (a start that is refused says them too), then run this again. Nothing was changed.`);
    if (ids.includes(lostId)) throw new Error(`The ${SERVICE_NAME[service]} was last started with the key "${lostId}", so the sign-ins stored under it are not lost. If it is gone from there now, restart the ${SERVICE_NAME[service]} first. Nothing was changed.`);
  }
  const recorded = await recordedKey(db, lostId);
  const held = recorded === undefined ? undefined : keys.checksAs(lostId).find((one) => one.mark === recorded);
  if (held) throw new Error(`The key this database knows as "${lostId}" is not lost: it is in TOKEN_KEYS under the name "${held.id}". Give it the name "${lostId}" again, on the API and the worker. Nothing was changed.`);
  const lost = await db
    .select({ id: socialAccounts.id })
    .from(socialAccountSecrets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
    .where(and(eq(socialAccounts.status, 'connected'), sql`starts_with(${socialAccountSecrets.secrets}, ${`${lostId}.`})`));
  let asked = 0;
  for (const { id } of lost) if (await markNeedsReconnecting(db, id, 'needs_reconnecting', undefined, onMarked, false, undefined, lostId)) asked += 1;
  return asked;
}

/** The networks whose accounts' name, handle and picture are kept only `profileDays` without being read again. */
const PROFILE_DAYS = (Object.keys(RULES) as Array<keyof typeof RULES>).flatMap((name) => {
  const days = name === 'test' ? undefined : RULES[name].profileDays;
  return days === undefined ? [] : [{ network: name as Network, days }];
});

/** How a forgotten account's ID is kept: a code of it that only Builtiz's keys can make, never the ID. */
const FORGOTTEN = 'forgotten:';
const FORGOTTEN_PURPOSE = 'forgotten social account';

/**
 * The code an account's ID is kept as once Builtiz forgets the account (YouTube, Developer Policies III.D.2 and
 * III.E.4): a mark of the Builtiz account and the network's ID made with `TOKEN_KEYS` (HMAC, a key of its own for this
 * purpose). A network's IDs are often public (a YouTube channel's is), so a plain hash could be matched by anyone holding
 * the table; this one only by Builtiz, when the same account connects again.
 */
export function forgottenId(keys: TokenKeys, accountId: string, networkAccountId: string): string {
  return `${FORGOTTEN}${keys.sign(FORGOTTEN_PURPOSE, `${accountId}:${networkAccountId}`)}`;
}

/** The code to keep: with no keys (social accounts turned off) one nothing can match, so nothing of the ID is kept. */
function codeFor(keys: TokenKeys | undefined, accountId: string, networkAccountId: string): string {
  return keys ? forgottenId(keys, accountId, networkAccountId) : `${FORGOTTEN}${randomUUID()}`;
}

/** Whether a kept ID is the code of this network ID, made by any key still held (so a new key never loses a channel). */
function isForgottenAs(keys: TokenKeys, accountId: string, networkAccountId: string, kept: string): boolean {
  return kept.startsWith(FORGOTTEN) && keys.verify(FORGOTTEN_PURPOSE, `${accountId}:${networkAccountId}`, kept.slice(FORGOTTEN.length));
}

/** The account's forgotten account on this network whose code is this network ID's, if there is one. */
async function findForgotten(db: Database | TxDatabase, keys: TokenKeys, accountId: string, network: Network, networkAccountId: string, lock = false): Promise<string | undefined> {
  // With the lock, the raw ID's row too: a Disconnect coding it meanwhile is waited for, then read again by its code.
  const query = db
    .select({ id: socialAccounts.networkAccountId })
    .from(socialAccounts)
    .where(and(
      eq(socialAccounts.accountId, accountId),
      eq(socialAccounts.network, network),
      or(sql`${socialAccounts.networkAccountId} like ${`${FORGOTTEN}%`}`, lock ? eq(socialAccounts.networkAccountId, networkAccountId) : sql`false`),
    ))
    .orderBy(asc(socialAccounts.id));
  const kept = lock ? await query.for('update') : await query;
  return kept.find((one) => isForgottenAs(keys, accountId, networkAccountId, one.id))?.id;
}

/**
 * The code to write for an account forgotten now. Another account of this person on this network may already hold the
 * same code (only after a race this code waits out); then a code nothing matches, so nothing of the ID is kept and the
 * write never fails.
 */
async function freeCodeFor(tx: TxDatabase, keys: TokenKeys | undefined, accountId: string, network: Network, networkAccountId: string): Promise<string> {
  const code = codeFor(keys, accountId, networkAccountId);
  const [held] = await tx
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network), eq(socialAccounts.networkAccountId, code)));
  return held ? `${FORGOTTEN}${randomUUID()}` : code;
}

/**
 * Forgets what Builtiz keeps from a network that limits it (YouTube: 30 days, Developer Policies III.E.4) once it was
 * not read again in that time. A connected account loses only its name, handle and picture: it still posts, and its
 * next renewal reads them again. An account that is not connected (disconnected, or its sign-in removed at the network,
 * III.D.2: within 30 days, found at its renewal) also loses its sign-in and its ID, kept only as a code
 * (`forgottenId`), so connecting it again still finds its posts. Answers how many accounts it changed.
 */
export async function forgetOldProfiles(db: Database, networks: Networks): Promise<number> {
  let cleared = 0;
  for (const { network, days } of PROFILE_DAYS) {
    const { count, deleted } = await inTransaction(db, async ({ db: tx }) => {
      // The accounts' rows, locked, then their sign-ins: the order everywhere.
      const rows = (await tx.execute(sql`
        select s.id, s.account_id, s.network_account_id, s.status from social_accounts s
        where s.network = ${network}
          and (s.profile_read_at < now() - make_interval(days => ${days}) or s.status = 'disconnected')
          and (s.name <> '' or s.handle <> '' or s.avatar_url is not null
            or (s.status <> 'connected' and (s.network_account_id not like ${`${FORGOTTEN}%`}
              or exists (select 1 from social_account_secrets k where k.social_account_id = s.id))))
        order by s.id
        for update of s`)).rows as Array<{ id: string; account_id: string; network_account_id: string; status: string }>;
      for (const one of rows) {
        const ended = one.status !== 'connected';
        const kept = ended && !one.network_account_id.startsWith(FORGOTTEN) ? await freeCodeFor(tx, networks.keys, one.account_id, network, one.network_account_id) : one.network_account_id;
        await tx.update(socialAccounts).set({ name: '', handle: '', avatarUrl: null, networkAccountId: kept }).where(eq(socialAccounts.id, one.id));
      }
      const ended = rows.filter((one) => one.status !== 'connected').map((one) => one.id);
      const deleted = ended.length > 0
        ? await tx.delete(socialAccountSecrets).where(inArray(socialAccountSecrets.socialAccountId, ended)).returning({ id: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
        : [];
      return { count: rows.length, deleted };
    });
    cleared += count;
    // A sign-in deleted here is also ended at the network (a revoke at Google, III.D.2), once the deletion has
    // committed: a removal at Google answers that the token is gone, which counts as ended. The row is read again
    // first: one reconnected meanwhile is skipped, as a revoke ends every token of the grant, the new connection's too.
    for (const one of deleted) {
      const [row] = await db.select().from(socialAccounts).where(eq(socialAccounts.id, one.id));
      if (row && row.status !== 'connected') await signOutAtNetwork(db, networks, row, one.secrets);
    }
  }
  return cleared;
}

export interface ListedAccount {
  row: SocialAccountRow;
  displayName: string;
  onHold: number;
  channelUrl?: string;
  recentPostUrl?: string;
}

type Receipt = { url: string; externalId: string };
type AccountLinks = Pick<ListedAccount, 'channelUrl' | 'recentPostUrl'>;

// A webhook can move and a chat can change id. Only use a stored receipt when its account and post still match.
function accountLinks(row: SocialAccountRow, receipts: Receipt[] | null): AccountLinks {
  if (row.status !== 'connected') return {};
  if (row.network === 'discord' && row.discordGuildId !== null) {
    const snowflake = /^\d{15,21}$/;
    return snowflake.test(row.discordGuildId) && snowflake.test(row.networkAccountId)
      ? { channelUrl: channelAddress(row.discordGuildId, row.networkAccountId) } : {};
  }
  for (const receipt of receipts ?? []) {
    const links = linksFromReceipt(row, receipt);
    if (links) return links;
  }
  return {};
}

function linksFromReceipt(row: SocialAccountRow, receipt: Receipt): AccountLinks | undefined {
  if (row.network === 'discord') {
    const match = /^https:\/\/discord\.com\/channels\/(\d{15,21})\/(\d{15,21})\/(\d{15,21})$/.exec(receipt.url);
    if (match && match[2] === row.networkAccountId && match[3] === receipt.externalId) {
      return { channelUrl: channelAddress(match[1]!, row.networkAccountId) };
    }
  }
  if (row.network === 'x' && /^[1-9]\d{0,19}$/.test(row.networkAccountId)) {
    // The handle at publication can change owners. Only link by the post ID on a matching delivery.
    const match = /^https:\/\/x\.com\/(?:\w{1,15}|i\/web)\/status\/([1-9]\d{0,19})$/.exec(receipt.url);
    if (match && match[1] === receipt.externalId) return { recentPostUrl: xPostAddress(receipt.externalId, '') };
  }
  if (row.network === 'linkedin' && /^[A-Za-z0-9_-]{1,100}$/.test(row.networkAccountId)) {
    // A LinkedIn post ID names a post, never the person's profile. Both pieces must come from the same receipt.
    if (/^urn:li:(share|ugcPost):[1-9]\d{0,19}$/.test(receipt.externalId) && linkedinPostAddress(receipt.externalId) === receipt.url) {
      return { recentPostUrl: receipt.url };
    }
  }
  if (row.network === 'telegram' && !row.handle) {
    const message = /^https:\/\/t\.me\/c\/\d{10,17}\/([1-9]\d{0,9})$/.exec(receipt.url)?.[1];
    if (message && receipt.externalId === `${row.networkAccountId}:${message}` && telegramPostAddress(row, Number(message)) === receipt.url) {
      return { recentPostUrl: receipt.url };
    }
  }
  return undefined;
}

/**
 * The account's social accounts, oldest first: every connected one and every one that needs reconnecting,
 * and a disconnected one only while it still has posts on hold (so the person sees why they wait).
 */
export async function list(db: Database | TxDatabase, accountId: string): Promise<{ accounts: ListedAccount[]; onTestNetwork: number }> {
  // Written with the tables' names: inside a one-table read, Drizzle leaves the table off a column, and `id` would then be the post's.
  // A post held for a plan is not about this account: not counted among the account's posts on hold.
  const onHold = sql<number>`(select count(*)::int from posts p where p.social_account_id = social_accounts.id and p.status = 'on_hold' and (p.problem is null or p.problem not in ('needs_plan', 'posting_paused')))`;
  // Bound the receipt lookup by the publish-time index. Return candidates in delivery order so an unusable
  // newer receipt cannot hide an older confirmed one within that window.
  const receipts = sql<Receipt[] | null>`case when social_accounts.status = 'connected' and
    (social_accounts.network in ('linkedin', 'x')
      or (social_accounts.network = 'discord' and social_accounts.discord_guild_id is null)
      or (social_accounts.network = 'telegram' and social_accounts.handle = ''))
    then (
      select json_agg(json_build_object('url', recent.url, 'externalId', recent.external_id)
        order by recent.posted_at desc, recent.id desc) from (
        select p.status, p.posted_at, p.url, p.external_id, p.id from posts p
        where p.social_account_id = social_accounts.id and p.account_id = social_accounts.account_id
          and p.network = social_accounts.network and p.status <> 'canceled' and p.publish_at <= now()
        order by p.publish_at desc limit 20
      ) recent where recent.status = 'posted' and recent.posted_at is not null
        and recent.url is not null and recent.external_id is not null
    ) end`;
  const rows = await db
    .select({ row: socialAccounts, displayName: destinationDisplayName, onHold, receipts })
    .from(socialAccounts)
    .where(eq(socialAccounts.accountId, accountId))
    .orderBy(asc(socialAccounts.createdAt), asc(socialAccounts.id));
  const [waiting] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(posts)
    .where(and(eq(posts.accountId, accountId), eq(posts.status, 'scheduled'), isNull(posts.socialAccountId)));
  return {
    accounts: rows
      .filter(({ row, onHold: held }) => row.status !== 'disconnected' || held > 0)
      .map(({ row, displayName, onHold, receipts }) => ({ row, displayName, onHold, ...accountLinks(row, receipts) })),
    onTestNetwork: waiting?.total ?? 0,
  };
}

/**
 * The social account a new post goes to when the caller names none: the oldest connected one; else the
 * oldest that needs reconnecting (the post then waits on hold for it, and never slips to the test network
 * unseen); else none (the test network).
 */
export async function defaultFor(db: Database | TxDatabase, accountId: string): Promise<SocialAccountRow | undefined> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')))
    .orderBy(sql`${socialAccounts.status} <> 'connected'`, asc(socialAccounts.createdAt), asc(socialAccounts.id))
    .limit(1)
    // Held until the caller's transaction ends, so a reconnect waits for a post being written for this account
    // and then schedules it, instead of missing it.
    .for('share');
  return row;
}

/** One of the account's social accounts, while it is connected. */
export async function readConnected(db: Database | TxDatabase, accountId: string, id: string): Promise<SocialAccountRow | undefined> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.id, id), eq(socialAccounts.accountId, accountId), eq(socialAccounts.status, 'connected')));
  return row;
}

/** One of the account's social accounts that a new post may be set to: connected, or waiting to be reconnected. */
export async function readForNewPost(db: Database | TxDatabase, accountId: string, id: string): Promise<SocialAccountRow | undefined> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.id, id), eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')))
    .for('share');
  return row;
}

/** Takes a social account off a draft's chosen ones, unless a live post of the draft still goes there. */
export async function unchooseIfUnused(tx: TxDatabase, draftId: string, socialAccountId: string): Promise<void> {
  await tx
    .delete(draftSocialAccounts)
    .where(
      and(
        eq(draftSocialAccounts.draftId, draftId),
        eq(draftSocialAccounts.socialAccountId, socialAccountId),
        sql`not exists (select 1 from posts p where p.draft_id = ${draftId} and p.social_account_id = ${socialAccountId} and p.status <> 'canceled')`,
      ),
    );
}

/**
 * "Post them on Bluesky": the account's scheduled posts that go to the test network are set to post on this
 * social account, at their own times. Only posts still scheduled move. Each gets a job in its new lane, in the
 * same transaction; the job it had in the old lane finds it claimed, or posts it once.
 */
export async function adoptTestPosts(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  id: string,
  /** A network's own count of an account's posts (X): the moved posts must fit it, or none moves. */
  check?: CheckPlace,
): Promise<{ kind: 'done'; moved: number; postIds: string[] } | { kind: 'not_found' } | ({ kind: 'refused' } & Refusal)> {
  const account = await readConnected(db, accountId, id);
  if (!account) return { kind: 'not_found' };
  const refused = new Error('over the network count');
  let reason: Refusal = { reason: '' };
  try {
    return await inTransaction(db, async ({ db: tx, executor }) => {
      if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    const moved = await tx
      .update(posts)
      .set({ socialAccountId: account.id, network: account.network })
      .where(
        and(
          eq(posts.accountId, accountId),
          eq(posts.status, 'scheduled'),
          isNull(posts.socialAccountId),
          // A draft already posting to this social account keeps its test post where it is: one live post per account.
          sql`not exists (select 1 from posts other where other.draft_id = posts.draft_id and other.social_account_id = ${account.id} and other.status <> 'canceled')`,
        ),
      )
      .returning({ id: posts.id, draftId: posts.draftId, at: sql<Date>`greatest(${posts.publishAt}, ${posts.notBefore})` });
    const over = await overCount(tx, check, moved.map((post) => post.id));
    if (over) {
      reason = over;
      throw refused;
    }
    for (const post of moved) await queue.schedulePublish(post.id, account.id, new Date(post.at), executor);
    // Each draft moved now goes to this account, as if the person had chosen it.
    if (moved.length > 0) {
      await tx.insert(draftSocialAccounts).values(moved.map((post) => ({ draftId: post.draftId, socialAccountId: account.id }))).onConflictDoNothing();
    }
    return { kind: 'done' as const, moved: moved.length, postIds: moved.map((post) => post.id) };
    });
  } catch (error) {
    if (error === refused) return { kind: 'refused', ...reason };
    throw error;
  }
}

/**
 * Undo of that move: the posts it took go back to the test network, each only while it is still scheduled and
 * still set to this social account, with a job in the account's own lane. A post that was posted, moved again or
 * put on hold meanwhile stays as it is. `postIds` must be the move's own list: the route takes it only from the
 * sealed value the move answered.
 */
export async function undoAdoptTestPosts(db: Database, queue: Pick<Queue, 'schedulePublish'>, accountId: string, id: string, postIds: string[]): Promise<number> {
  if (postIds.length === 0) return 0;
  return inTransaction(db, async ({ db: tx, executor }) => {
    const back = await tx
      .update(posts)
      .set({ socialAccountId: null, network: 'fake', postKey: null, problem: null, notBefore: null })
      .where(and(eq(posts.accountId, accountId), eq(posts.socialAccountId, id), eq(posts.status, 'scheduled'), inArray(posts.id, postIds)))
      .returning({ id: posts.id, draftId: posts.draftId, publishAt: posts.publishAt });
    for (const post of back) {
      await queue.schedulePublish(post.id, accountId, post.publishAt, executor);
      await unchooseIfUnused(tx, post.draftId, id);
    }
    return back.length;
  });
}

/**
 * Stores every sign-in, Builtiz's app secret on each server and each open video upload again under the newest key in
 * TOKEN_KEYS, so an older key can then be removed from it; so is each connect in progress. Not stored again, because
 * it ends by itself: the Undo of a move of test posts (sealed into the page that offers it). The codes of forgotten accounts are marks, checked against every key still held. One row at a time, each under its lock. A row that cannot be read (its key is already gone) is counted
 * and left as it is. Never prints a value.
 */
export async function reencryptAll(db: Database, keys: TokenKeys): Promise<{ stored: number; unreadable: number; unreadableNotConnected: number; serverApps: { stored: number; unreadable: number }; uploads: { stored: number; unreadable: number }; connectStarts: { stored: number; unreadable: number } }> {
  // By itself, whoever calls: never under a key the services do not store with.
  if (!(await mayStoreUnderNewest(db, keys, false))) throw new KeyNotInUse(keys.ids()[0] ?? '');
  const rows = await db.select({ id: socialAccountSecrets.socialAccountId }).from(socialAccountSecrets);
  let stored = 0;
  let unreadable = 0;
  let unreadableNotConnected = 0;
  for (const { id } of rows) {
    await inTransaction(db, async ({ db: tx }) => {
      const [row] = await tx.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id)).for('update');
      if (!row) return;
      const readable = readStored(keys, id, row.secrets);
      if (readable === undefined) {
        unreadable += 1;
        // An account already waiting for its person to reconnect cannot post until it does, with or without the old key.
        const [account] = await tx.select({ status: socialAccounts.status }).from(socialAccounts).where(eq(socialAccounts.id, id));
        if (account?.status !== 'connected') unreadableNotConnected += 1;
        return;
      }
      await tx.update(socialAccountSecrets).set({ secrets: keys.encrypt(readable, boundTo(id)) }).where(eq(socialAccountSecrets.socialAccountId, id));
      stored += 1;
    });
  }
  // Builtiz's own app secret on each server (Mastodon) is encrypted with the same keys.
  // And each open video upload (`posts.upload_session_url`): under the old key it could not be read once that key goes.
  // And each connect a person is in the middle of (`connect_starts.code_verifier`, 10 minutes): they come back to one that still finishes.
  return { stored, unreadable, unreadableNotConnected, serverApps: await reencryptServerApps(db, keys), uploads: await reencryptUploadSessions(db, keys), connectStarts: await reencryptConnectStarts(db, keys) };
}
