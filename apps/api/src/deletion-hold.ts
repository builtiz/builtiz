import { accounts, type TxDatabase } from '@builtiz/db';
import { eq } from 'drizzle-orm';

/** Lock before a claim or arm. Deletion marks the account under FOR UPDATE and commits before trying to remove rows. */
export async function mayPublish(db: TxDatabase, accountId: string): Promise<boolean> {
  const [account] = await db.select({ requested: accounts.deletionRequestedAt })
    .from(accounts).where(eq(accounts.id, accountId)).for('key share');
  return account?.requested === null;
}

export const deletionRefusal = {
  kind: 'refused',
  reason: 'Posting is paused because you asked to delete your account.',
  more: 'Contact support if you need help with this request.',
} as const;
