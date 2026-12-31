import { POST_TEMPLATES_MAX, type PostTemplate } from '@builtiz/contracts';
import { accounts, inTransaction, postTemplates, type Database } from '@builtiz/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { isUniqueBreak } from './unique-break.js';

const fields = { id: postTemplates.id, name: postTemplates.name, text: postTemplates.text };

function answer(row: { id: string; name: string | null; text: string | null }): PostTemplate {
  // The table's check constraint requires both fields for every active template.
  if (row.name === null || row.text === null) throw new Error('An active post template has no words');
  return { id: row.id, name: row.name, text: row.text };
}

export async function listPostTemplates(db: Database, accountId: string): Promise<PostTemplate[]> {
  const rows = await db.select(fields).from(postTemplates)
    .where(and(eq(postTemplates.accountId, accountId), isNull(postTemplates.deletedAt)))
    .orderBy(asc(postTemplates.name), asc(postTemplates.id));
  return rows.map(answer);
}

/** Reads the exact shared words of an active template in this account. */
export async function readPostTemplate(db: Database, accountId: string, id: string): Promise<PostTemplate | undefined> {
  const [row] = await db.select(fields).from(postTemplates)
    .where(and(eq(postTemplates.accountId, accountId), eq(postTemplates.id, id), isNull(postTemplates.deletedAt)));
  return row ? answer(row) : undefined;
}

type SaveResult =
  | { kind: 'saved'; template: PostTemplate }
  | { kind: 'name_taken' | 'too_many' | 'id_taken' | 'account_gone' };

/** Serialize writes per account so saves from different devices cannot exceed its allowance. */
export async function savePostTemplate(db: Database, accountId: string, id: string, input: { name: string; text: string }): Promise<SaveResult> {
  try {
    return await inTransaction(db, async ({ db: tx }) => {
      const [account] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for('update');
      if (!account) return { kind: 'account_gone' };

      const [existing] = await tx.select().from(postTemplates)
        .where(and(eq(postTemplates.accountId, accountId), eq(postTemplates.id, id)));
      if (existing) {
        if (existing.deletedAt || existing.name !== input.name || existing.text !== input.text) return { kind: 'id_taken' };
        return { kind: 'saved', template: answer(existing) };
      }

      const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(postTemplates)
        .where(and(eq(postTemplates.accountId, accountId), isNull(postTemplates.deletedAt)));
      if ((count?.n ?? 0) >= POST_TEMPLATES_MAX) return { kind: 'too_many' };

      const [row] = await tx.insert(postTemplates).values({ accountId, id, ...input }).returning(fields);
      if (!row) throw new Error('The saved post template was not returned');
      return { kind: 'saved', template: answer(row) };
    });
  } catch (error) {
    if (isUniqueBreak(error, 'post_templates_account_name_idx')) return { kind: 'name_taken' };
    throw error;
  }
}

/** Erase the words and keep only the id of a deleted row to prevent a stale save from recreating it. */
export async function deletePostTemplate(db: Database, accountId: string, id: string): Promise<void> {
  await inTransaction(db, async ({ db: tx }) => {
    await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for('update');
    await tx.update(postTemplates).set({ name: null, text: null, deletedAt: sql`now()` })
      .where(and(eq(postTemplates.accountId, accountId), eq(postTemplates.id, id), isNull(postTemplates.deletedAt)));
  });
}
