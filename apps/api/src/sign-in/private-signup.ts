import { createHash, randomBytes } from 'node:crypto';
import { authOneTimeCodes, authSignInMethods, authUsers, inTransaction, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, like, sql } from 'drizzle-orm';
import { hostedSignupsHavePlan } from '../billing/billing-agree.js';
import type { BillingMode } from '../billing/plans.js';
import { ensureAccountIn } from './accounts.js';
import type { SignInConfig } from './config.js';
import { emails, type Mailer } from './mailer.js';
import { SIGNUP_EMAIL } from './sign-up-address.js';

/**
 * One email invitation for checking a closed copy. The ordinary signup routes never issue these links.
 * The operator alone can mail or withdraw an invitation. One transaction serializes issuing, withdrawing
 * and finishing it across processes, and permanently records the successful enrollment without keeping an email.
 */
const INVITATION = 'sign-up:private:';
const USED = 'private-sign-up:used';
const TOKEN_PREFIX = 'private.';
const identifierOf = (token: string) => INVITATION + createHash('sha256').update(token).digest('hex');
const pending = like(authOneTimeCodes.identifier, INVITATION + '%');
const unexpired = sql`${authOneTimeCodes.expiresAt} > clock_timestamp()`;
const lock = (db: TxDatabase) => db.execute(sql`select pg_advisory_xact_lock(hashtext('builtiz.private-signup'))`);

export interface PrivateSignupPolicy {
  config: SignInConfig;
  billingMode: BillingMode;
}

export function isPrivateSignupToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

function enabled({ config }: PrivateSignupPolicy): boolean {
  return config.privateSignup === true && config.signUps === 'closed' && Boolean(config.mail);
}

function ready(db: TxDatabase, { config, billingMode }: PrivateSignupPolicy): Promise<boolean> {
  // This invitation is for a Free-plan trial, including on a self-hosted or local copy.
  return billingMode === 'free' ? hostedSignupsHavePlan(db, config.appUrl, billingMode) : Promise.resolve(false);
}

function earlierPerson(db: TxDatabase, email: string) {
  return db.select({ id: authUsers.id }).from(authUsers).where(sql`lower(${authUsers.email}) = ${email}`).limit(1);
}

/** Only the sign-in screen holding the exact token may read its email. Reads are safe to repeat. */
export async function peekPrivateSignup(db: Database, policy: PrivateSignupPolicy, token: string): Promise<{ email: string } | undefined> {
  if (!enabled(policy)) return undefined;
  const [row] = await db.select({ email: authOneTimeCodes.value }).from(authOneTimeCodes)
    .where(and(eq(authOneTimeCodes.identifier, identifierOf(token)), unexpired)).limit(1);
  return row && SIGNUP_EMAIL.test(row.email) ? row : undefined;
}

type IssueResult = 'sent' | 'disabled' | 'unready' | 'invalid_email' | 'existing_account' | 'waiting' | 'spent';

/** Called only by the operator's command. A failed mail leaves the invitation pending until revoked. */
export async function issuePrivateSignup({ db, config, billingMode, mailer, email: address }: PrivateSignupPolicy & {
  db: Database;
  mailer: Mailer;
  email: string;
}): Promise<IssueResult> {
  const policy = { config, billingMode };
  if (!enabled(policy)) return 'disabled';
  const email = address.trim().toLowerCase();
  if (email.length > 254 || !SIGNUP_EMAIL.test(email)) return 'invalid_email';
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const outcome = await inTransaction(db, async ({ db: tx }) => {
    await lock(tx);
    if ((await tx.select({ id: authOneTimeCodes.id }).from(authOneTimeCodes).where(eq(authOneTimeCodes.identifier, USED)).limit(1)).length) return 'spent';
    if (!(await ready(tx, policy))) return 'unready';
    if ((await earlierPerson(tx, email)).length) return 'existing_account';
    if ((await tx.select({ id: authOneTimeCodes.id }).from(authOneTimeCodes).where(and(pending, unexpired)).limit(1)).length) return 'waiting';
    await tx.delete(authOneTimeCodes).where(pending);
    await tx.insert(authOneTimeCodes).values({
      identifier: identifierOf(token),
      value: email,
      expiresAt: sql`clock_timestamp() + interval '24 hours'`,
    });
    return 'issued';
  });
  if (outcome !== 'issued') return outcome;
  await mailer.send(emails.finishSignUp(email, `${config.appUrl}/choose-password?token=${token}`));
  return 'sent';
}

/** Stops an unused link, even if the invitation switch is off. A spent invitation cannot be reset here. */
export async function revokePrivateSignup(db: Database): Promise<void> {
  await inTransaction(db, async ({ db: tx }) => {
    await lock(tx);
    await tx.delete(authOneTimeCodes).where(pending);
  });
}

type FinishResult =
  | { kind: 'done'; user: typeof authUsers.$inferSelect; methodId: string }
  | { kind: 'dead' }
  | { kind: 'taken' }
  | { kind: 'closed' };

/**
 * The verified email's new person, password, Free account and spent marker commit together. Use the sign-in
 * library's password hash and the regular account provisioning. No existing account or public signup is allowed
 * through this path. Session creation and mail take place afterward using the ordinary sign-in flow.
 */
export async function finishPrivateSignup(db: Database, policy: PrivateSignupPolicy, token: string, hashPassword: () => Promise<string>): Promise<FinishResult> {
  // Don't hash passwords for an unknown token, and don't hold the database lock while hashing.
  if (!(await peekPrivateSignup(db, policy, token))) return { kind: 'dead' };
  const password = await hashPassword();
  return inTransaction(db, async ({ db: tx }) => {
    await lock(tx);
    const [row] = await tx.select({ id: authOneTimeCodes.id, email: authOneTimeCodes.value }).from(authOneTimeCodes)
      .where(and(eq(authOneTimeCodes.identifier, identifierOf(token)), unexpired)).for('update').limit(1);
    if (!row || !SIGNUP_EMAIL.test(row.email)) return { kind: 'dead' };
    if ((await tx.select({ id: authOneTimeCodes.id }).from(authOneTimeCodes).where(eq(authOneTimeCodes.identifier, USED)).limit(1)).length) return { kind: 'dead' };
    if (!(await ready(tx, policy))) return { kind: 'closed' };
    if ((await earlierPerson(tx, row.email)).length) return { kind: 'taken' };
    const [user] = await tx.insert(authUsers).values({ email: row.email, emailVerified: true })
      .onConflictDoNothing({ target: authUsers.email }).returning();
    if (!user) return { kind: 'taken' };
    // If any of these writes fails, neither account nor spent marker exists and the invite remains usable.
    const [method] = await tx.insert(authSignInMethods).values({ userId: user.id, providerId: 'credential', accountId: user.id, password })
      .returning({ id: authSignInMethods.id });
    await ensureAccountIn(tx, user.id, { freePlanEnrolled: true });
    await tx.delete(authOneTimeCodes).where(pending);
    // This contains no person or token. The operator can no longer issue another enrollment on this copy.
    await tx.insert(authOneTimeCodes).values({ identifier: USED, value: 'used', expiresAt: new Date('9999-12-31T00:00:00Z') });
    return { kind: 'done', user, methodId: method!.id };
  });
}
