import { analyticsOn, sendEvent, setPerson, SIGN_IN_METHODS, type SignInMethod } from '@builtiz/analytics';
import { accounts, authSignInMethods, authUsers, inTransaction, memberships, type Database } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';

/** The account a person works in, or nothing if they have none yet. */
export async function accountOf(db: Database, userId: string): Promise<string | undefined> {
  const [row] = await db.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
  return row?.accountId;
}

/**
 * Gives a person their account, once. Run when a person is created; safe to
 * run again. Everyone gets a new, empty account, with one exception:
 * `takeEarlierDrafts` lets the very first person take the account that holds
 * the drafts written before sign-in existed, if the migration made one. It is
 * passed only for the person who proved they run this copy (the first-person
 * code), never on a copy where anyone may create an account.
 */
export async function ensureAccountFor(db: Database, userId: string, { takeEarlierDrafts = false } = {}): Promise<string> {
  return inTransaction(db, async ({ db: tx }) => {
    // One at a time, so two people created at the same moment never share the earlier drafts.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('builtiz.ensure-account'))`);
    const [mine] = await tx.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
    if (mine) return mine.accountId;
    const [people] = await tx.select({ count: sql<number>`count(*)::int` }).from(authUsers);
    let accountId: string | undefined;
    if (takeEarlierDrafts && (people?.count ?? 0) <= 1) {
      const [ownerless] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(sql`not exists (select 1 from ${memberships} where ${memberships.accountId} = ${accounts.id})`)
        .orderBy(accounts.createdAt)
        .limit(1);
      accountId = ownerless?.id;
    }
    if (!accountId) {
      const [made] = await tx.insert(accounts).values({}).returning({ id: accounts.id });
      accountId = made!.id;
    }
    await tx.insert(memberships).values({ userId, accountId, role: 'owner' });
    return accountId;
  });
}

/**
 * `account_created`, when a person's first way to sign in is saved: how they signed up (`credential` is Builtiz's
 * own email sign-in) and the day, also kept on the person. Its id is made from the account, so it is counted once
 * however often this runs. A method the catalogue does not know is refused there. Never throws.
 */
export async function reportAccountCreated(db: Database, userId: string, providerId: string): Promise<void> {
  if (!analyticsOn()) return;
  try {
    const method = (providerId === 'credential' ? 'email' : providerId) as SignInMethod;
    // The library may still hold this method in its own transaction, so it may not be counted here yet: 0 or 1 is the first.
    const [methods] = await db.select({ count: sql<number>`count(*)::int` }).from(authSignInMethods).where(eq(authSignInMethods.userId, userId));
    if ((methods?.count ?? 0) > 1) return;
    const [account] = await db
      .select({ id: accounts.id, createdAt: accounts.createdAt })
      .from(memberships)
      .innerJoin(accounts, eq(accounts.id, memberships.accountId))
      .where(eq(memberships.userId, userId));
    if (!account) return;
    sendEvent(db, account.id, 'account_created', { sign_in_method: method }, { seed: account.id, at: account.createdAt });
    if ((SIGN_IN_METHODS as readonly string[]).includes(method)) {
      setPerson(db, account.id, { signed_up_on: account.createdAt.toISOString().slice(0, 10), sign_in_method: method });
    }
  } catch (error) {
    console.log(`[analytics] account_created not sent: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}
