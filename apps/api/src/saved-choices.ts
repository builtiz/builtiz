import { refuseTwoOnOne } from './posts.js';
import type { SavedChoice } from '@builtiz/contracts';
import { accounts, inTransaction, SAVED_CHOICES_MAX, savedChoices, socialAccounts, type Database } from '@builtiz/db';
import { isUniqueBreak } from './unique-break.js';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';

/**
 * Saved choices: social accounts a person named in the composer, so one press chooses them again. Every query
 * here names the account, so one account can never reach another's choice.
 */

type Row = typeof savedChoices.$inferSelect;

/** The account's social accounts that can be chosen now: every one but those disconnected. */
async function choosable(db: Database, accountId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')));
  return new Set(rows.map((row) => row.id));
}

function answer(row: Row, kept: Set<string>): SavedChoice & { unavailableCount: number } {
  // A social account disconnected or removed since is left out; connected again, it comes back.
  const socialAccountIds = row.socialAccountIds.filter(id => kept.has(id));
  return {
    id: row.id,
    name: row.name,
    socialAccountIds,
    unavailableCount: row.socialAccountIds.length - socialAccountIds.length,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function savedChoiceRows(db: Database, accountId: string) {
  return Promise.all([
    db.select().from(savedChoices).where(eq(savedChoices.accountId, accountId)).orderBy(asc(savedChoices.createdAt), asc(savedChoices.id)),
    choosable(db, accountId),
  ]);
}

/** Oldest first: the order they were saved in, so a chip never moves when another is saved. */
export async function listSavedChoices(db: Database, accountId: string): Promise<SavedChoice[]> {
  const [rows, kept] = await savedChoiceRows(db, accountId);
  return rows.map((row) => answer(row, kept));
}

/** The assistant must explain when a group would leave out any previously saved destinations. */
export async function listSavedChoicesWithAvailability(db: Database, accountId: string) {
  const [rows, kept] = await savedChoiceRows(db, accountId);
  return rows.map(row => {
    const choice = answer(row, kept);
    return {
      id: choice.id,
      name: choice.name,
      socialAccountIds: choice.socialAccountIds,
      unavailableCount: choice.unavailableCount,
    };
  });
}

export type SaveResult =
  | { kind: 'saved'; choice: SavedChoice }
  | { kind: 'unknown_social_account' }
  /** Two accounts on a network that takes one per post (X). */
  | { kind: 'two_on_one'; reason: string }
  | { kind: 'name_taken' }
  | { kind: 'too_many' }
  /** The id is another account's choice. The caller answers it like a missing one. */
  | { kind: 'id_taken' };

/**
 * Creates the choice, or replaces the name and accounts of the one with this id. The caller chooses the id, so
 * sending it twice is safe. The account's row is locked for the length of the save, so saves sent at once
 * cannot pass the limit together.
 *
 * A choice whose every social account is disconnected or removed is deleted here first: the composer cannot show
 * it, so the person could never delete it, yet it would count toward the limit and hold its name. One with any
 * account still connected is kept (its disconnected accounts come back if they are connected again).
 */
export async function saveChoice(db: Database, accountId: string, id: string, input: { name: string; socialAccountIds: string[] }): Promise<SaveResult> {
  try {
    return await inTransaction(db, async ({ db: tx }) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for('update');
      await tx.execute(sql`
        delete from saved_choices
        where account_id = ${accountId} and id <> ${id}
          and not exists (
            select 1 from social_accounts
            where social_accounts.account_id = ${accountId} and social_accounts.status <> 'disconnected'
              and social_accounts.id = any(saved_choices.social_account_ids))`);
      const owned = await tx
        .select({ id: socialAccounts.id, network: socialAccounts.network })
        .from(socialAccounts)
        .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected'), inArray(socialAccounts.id, input.socialAccountIds)));
      if (owned.length !== input.socialAccountIds.length) return { kind: 'unknown_social_account' } as const;
      const twice = refuseTwoOnOne(owned);
      if (twice) return { kind: 'two_on_one', ...twice } as const;
      const [existing] = await tx.select({ accountId: savedChoices.accountId }).from(savedChoices).where(eq(savedChoices.id, id));
      if (existing && existing.accountId !== accountId) return { kind: 'id_taken' } as const;
      if (!existing) {
        const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(savedChoices).where(eq(savedChoices.accountId, accountId));
        if ((count?.n ?? 0) >= SAVED_CHOICES_MAX) return { kind: 'too_many' } as const;
      }
      const [row] = await tx
        .insert(savedChoices)
        .values({ id, accountId, name: input.name, socialAccountIds: input.socialAccountIds })
        .onConflictDoUpdate({
          target: savedChoices.id,
          set: { name: input.name, socialAccountIds: input.socialAccountIds, updatedAt: sql`now()` },
          // Never another account's row, even if one were made between the read above and here.
          setWhere: eq(savedChoices.accountId, accountId),
        })
        .returning();
      if (!row) return { kind: 'id_taken' } as const;
      return { kind: 'saved', choice: answer(row, new Set(input.socialAccountIds)) } as const;
    });
  } catch (error) {
    if (isUniqueBreak(error, 'saved_choices_account_name_idx')) return { kind: 'name_taken' };
    if (isUniqueBreak(error, 'saved_choices_pkey')) return { kind: 'id_taken' };
    throw error;
  }
}

/** Deletes one of the account's choices. False when the account has none with this id. */
export async function deleteSavedChoice(db: Database, accountId: string, id: string): Promise<boolean> {
  const rows = await db.delete(savedChoices).where(and(eq(savedChoices.id, id), eq(savedChoices.accountId, accountId))).returning({ id: savedChoices.id });
  return rows.length > 0;
}

