import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { authOneTimeCodes, authSessions, authUsers, type Database } from '@builtiz/db';
import { and, eq, gt, not, or, sql } from 'drizzle-orm';

/**
 * "First person only": one account can be made on a new copy, then sign-ups
 * close by themselves. A stranger who finds the address first must not become
 * the owner, so the first account also needs a one-time code that the API
 * writes to its own log. Only someone who can read the host's log has it.
 *
 * The code is kept hashed in `auth_one_time_codes`. Typing it right gives the
 * browser a signed pass for 15 minutes. Creating the account deletes the code
 * row, and only one request can delete a row, so of two people racing to be
 * first exactly one gets through.
 */
const PURPOSE = 'first-person';
const CODE_LIVES_MS = 24 * 60 * 60 * 1000;
const PASS_LIVES_MS = 15 * 60 * 1000;
export const PASS_COOKIE = 'builtiz.setup';
export const PASS_LIVES_SECONDS = PASS_LIVES_MS / 1000;

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');

/**
 * How many people have an account. With `confirmedOnly` (a copy that sends email), a person counts once their
 * email is confirmed or they have ever been signed in: someone who mistyped their email can do neither, so they
 * must not close the copy. A person who signed in before email was turned on still counts.
 */
export async function countPeople(db: Database, { confirmedOnly = false } = {}): Promise<number> {
  const counted = db.select({ count: sql<number>`count(*)::int` }).from(authUsers);
  const [row] = await (confirmedOnly ? counted.where(or(eq(authUsers.emailVerified, true), hasSignedIn)) : counted);
  return row?.count ?? 0;
}

const hasSignedIn = sql`exists (select 1 from ${authSessions} where ${authSessions.userId} = ${authUsers.id})`;

/**
 * Removes accounts that were never used: email not confirmed and never signed in. Run when the first-person code
 * is used again, so a first try with a mistyped email leaves nothing behind. A person who ever signed in is kept.
 */
export async function forgetUnconfirmedPeople(db: Database): Promise<void> {
  await db.delete(authUsers).where(and(eq(authUsers.emailVerified, false), not(hasSignedIn)));
}

/**
 * Makes a new code when nobody has an account and no code is waiting (or `replace` is set), and
 * answers it so the caller can write it to the log. Answers nothing otherwise.
 */
export async function makeFirstPersonCode(
  db: Database,
  { replace = false, confirmedOnly = false, now = new Date() } = {},
): Promise<string | undefined> {
  if ((await countPeople(db, { confirmedOnly })) > 0) return undefined;
  const waiting = await db
    .select({ id: authOneTimeCodes.id })
    .from(authOneTimeCodes)
    .where(and(eq(authOneTimeCodes.identifier, PURPOSE), gt(authOneTimeCodes.expiresAt, now)));
  // `replace` throws a waiting code away for a new one. Without it a waiting code stays the code.
  if (waiting.length > 0 && !replace) return undefined;
  await db.delete(authOneTimeCodes).where(eq(authOneTimeCodes.identifier, PURPOSE));
  // 12 letters and digits a person can type, in three groups.
  const code = randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').match(/.{4}/g)!.join('-');
  await db.insert(authOneTimeCodes).values({ identifier: PURPOSE, value: hashOf(code), expiresAt: new Date(now.getTime() + CODE_LIVES_MS) });
  return code;
}

/** True when `code` is the waiting code. Does not use it up. */
export async function isFirstPersonCode(db: Database, code: string, { confirmedOnly = false, now = new Date() } = {}): Promise<boolean> {
  if ((await countPeople(db, { confirmedOnly })) > 0) return false;
  const rows = await db
    .select({ value: authOneTimeCodes.value })
    .from(authOneTimeCodes)
    .where(and(eq(authOneTimeCodes.identifier, PURPOSE), gt(authOneTimeCodes.expiresAt, now)));
  const given = Buffer.from(hashOf(code.trim()), 'hex');
  // Compared in constant time, so the answer's timing says nothing about the code.
  return rows.some((row) => {
    const kept = Buffer.from(row.value, 'hex');
    return kept.length === given.length && timingSafeEqual(kept, given);
  });
}

/** True when a pass's code hash is the waiting code's, so a sign-up may be started with it. Does not use it up. */
export async function isWaitingCodeHash(db: Database, codeHash: string, { confirmedOnly = false, now = new Date() } = {}): Promise<boolean> {
  if ((await countPeople(db, { confirmedOnly })) > 0) return false;
  const rows = await db
    .select({ id: authOneTimeCodes.id })
    .from(authOneTimeCodes)
    .where(and(eq(authOneTimeCodes.identifier, PURPOSE), eq(authOneTimeCodes.value, codeHash), gt(authOneTimeCodes.expiresAt, now)));
  return rows.length > 0;
}

/** The pass a browser carries after typing the code: the code's hash and an end time, signed so it cannot be made up. */
export function issuePass(secret: string, code: string, now = Date.now()): string {
  const body = `${hashOf(code.trim())}.${now + PASS_LIVES_MS}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** The code hash inside a pass, if the pass is ours and has not ended. */
export function readPass(secret: string, pass: string | undefined, now = Date.now()): string | undefined {
  const [hash, until, signature, ...rest] = (pass ?? '').split('.');
  if (!hash || !until || !signature || rest.length > 0) return undefined;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${hash}.${until}`).digest('hex'), 'hex');
  const given = Buffer.from(signature, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
  return Number(until) > now ? hash : undefined;
}

/**
 * Uses the code up. True for exactly one caller: the row is deleted, and a
 * second request finds nothing to delete. Also false once anyone has an account.
 */
export async function useFirstPersonCode(db: Database, codeHash: string, { confirmedOnly = false, now = new Date() } = {}): Promise<boolean> {
  if ((await countPeople(db, { confirmedOnly })) > 0) return false;
  const used = await db
    .delete(authOneTimeCodes)
    .where(and(eq(authOneTimeCodes.identifier, PURPOSE), eq(authOneTimeCodes.value, codeHash), gt(authOneTimeCodes.expiresAt, now)))
    .returning({ id: authOneTimeCodes.id });
  return used.length === 1;
}

/** Reads one cookie from a `cookie` header. */
export function cookieFrom(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
  }
  return undefined;
}
