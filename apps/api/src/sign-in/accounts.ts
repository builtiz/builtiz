import { analyticsOn, sendEvent, setPerson, SIGN_IN_METHODS, type SignInMethod } from '@builtiz/analytics';
import { accounts, authSignInMethods, authUsers, inTransaction, memberships, type Database } from '@builtiz/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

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
export async function reportAccountCreated(db: Database, userId: string, method: { id: string; providerId: string }): Promise<void> {
  if (!analyticsOn()) return;
  try {
    const signInMethod = (method.providerId === 'credential' ? 'email' : method.providerId) as SignInMethod;
    // The first is the person's earliest method row. The library may still hold this one in its own transaction, so
    // none may be visible yet: that is the first too. A method linked later finds an earlier one, and sends nothing
    // (a count of 1 or less could not tell a link from a sign-up while the first row was still unseen).
    const [earliest] = await db
      .select({ id: authSignInMethods.id })
      .from(authSignInMethods)
      .where(eq(authSignInMethods.userId, userId))
      .orderBy(asc(authSignInMethods.createdAt), asc(authSignInMethods.id))
      .limit(1);
    if (earliest && earliest.id !== method.id) return;
    const [account] = await db
      .select({ id: accounts.id, createdAt: accounts.createdAt })
      .from(memberships)
      .innerJoin(accounts, eq(accounts.id, memberships.accountId))
      .where(eq(memberships.userId, userId));
    if (!account) return;
    sendEvent(db, account.id, 'account_created', { sign_in_method: signInMethod }, { seed: account.id, at: account.createdAt });
    if ((SIGN_IN_METHODS as readonly string[]).includes(signInMethod)) {
      setPerson(db, account.id, { signed_up_on: account.createdAt.toISOString().slice(0, 10), sign_in_method: signInMethod });
    }
  } catch (error) {
    console.log(`[analytics] account_created not sent: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}

/**
 * A network just signed this person in. A password never proved to be theirs is taken away: anyone may sign up with
 * someone else's email, and once the owner confirms it (the link reaches them) and signs in with a network, the
 * stranger's password would still open their account. A password is proved by a sign-in with it, a reset from the
 * email or a change while signed in (`markPasswordUsed`); one proved stays, signed out or not. One statement, so it
 * is safe to run on every network sign-in, and one that failed is done by the next. Someone who set that password
 * themselves and never used it sets it again with "Forgot password?".
 */
export async function dropUnusedPassword(db: Database, userId: string): Promise<void> {
  await db
    .delete(authSignInMethods)
    .where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential'), isNull(authSignInMethods.passwordUsedAt)));
}

/** The person proved this password is theirs: it stays when a network signs them in (`dropUnusedPassword`). */
export async function markPasswordUsed(db: Database, userId: string): Promise<void> {
  await db
    .update(authSignInMethods)
    .set({ passwordUsedAt: sql`now()` })
    .where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential')));
}
