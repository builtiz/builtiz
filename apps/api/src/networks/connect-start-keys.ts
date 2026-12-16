import { connectStarts, type Database } from '@builtiz/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { TokenKeys } from './secrets.js';

/** What a connect's stored verifier is bound to: its own row, so one copied onto another row does not read. */
export const verifierBinding = (stateHash: string) => `connect_starts:${stateHash}:code_verifier`;

/**
 * Stores the verifier of every connect a person is in the middle of again under the newest key, for `rekey`: with the
 * old key then removed, they come back from the network to a connect that still finishes. Written only while it is
 * still the value read. One no key reads is counted and left: that person starts the connect again.
 */
export async function reencryptConnectStarts(db: Database, keys: TokenKeys): Promise<{ stored: number; unreadable: number }> {
  const rows = await db.select({ id: connectStarts.id, stateHash: connectStarts.stateHash, codeVerifier: connectStarts.codeVerifier }).from(connectStarts).where(isNotNull(connectStarts.codeVerifier));
  let stored = 0;
  let unreadable = 0;
  for (const row of rows) {
    let verifier: string;
    try {
      verifier = keys.decrypt(row.codeVerifier!, verifierBinding(row.stateHash));
    } catch {
      unreadable += 1;
      continue;
    }
    const written = await db
      .update(connectStarts)
      .set({ codeVerifier: keys.encrypt(verifier, verifierBinding(row.stateHash)) })
      .where(and(eq(connectStarts.id, row.id), eq(connectStarts.codeVerifier, row.codeVerifier!)))
      .returning({ id: connectStarts.id });
    stored += written.length;
  }
  return { stored, unreadable };
}
