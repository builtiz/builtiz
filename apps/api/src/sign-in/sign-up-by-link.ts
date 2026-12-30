import { createHash, randomBytes } from 'node:crypto';
import { authOneTimeCodes, authSessions, authSignInMethods, authUsers, inTransaction, memberships, posts, socialAccounts, type Database, type SocialNetwork } from '@builtiz/db';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { and, eq, gt, inArray, like, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { endEveryAssistantIn, reportEnded } from '../assistants.js';
import { reportAccountCreated } from './accounts.js';
import { isPrivateSignupToken, peekPrivateSignup, finishPrivateSignup, type PrivateSignupPolicy } from './private-signup.js';
import { SIGNUP_EMAIL } from './sign-up-address.js';

/**
 * Create account with email (Register, 16 Dec, "1c"). The form asks only for the email. The emailed link opens a
 * screen where the inbox's owner chooses the password, typed once, and that makes the account. Nothing exists before
 * then: a stranger who types someone's email leaves no account and no password behind, so the email's owner never
 * finds a stranger's password on their account.
 *
 * A waiting sign-up is a row in `auth_one_time_codes`: `sign-up:` and the hash of the link's token, so a copy of the
 * database cannot finish one. Its value holds the email. On a new copy the browser that finishes needs the set-up
 * code too (the cookie `/api/setup` gives), so a link sent to a mistyped address hands the copy to nobody.
 * Only a copy that sends email has these routes (auth.ts); one without takes the email and the password at once.
 */
const PREFIX = 'sign-up:';
const LINK_LIVES_MS = 24 * 60 * 60 * 1000;

export const SIGN_UP_WORDS = {
  dead: 'This link no longer works. Create your account again to get a new one.',
  email: 'Enter an email address, like name@company.com.',
  emailLetters: 'Builtiz takes an email address made of the letters a to z, digits, dots, hyphens, underscores and plus signs. Nothing was created.',
  tooShort: 'Choose a password of at least 10 characters. Nothing was created.',
  tooLong: 'A password can have at most 128 characters. Nothing was created.',
  taken: 'You already have an account with this email. Sign in, or choose "Forgot password?" there.',
  closed: 'This copy of Builtiz is not taking new accounts. Nothing was created.',
  needsCode: 'Enter the newest set-up code from the log first. Nothing was created.',
} as const;

interface Waiting {
  email: string;
}

export interface SignUpByLinkDeps {
  db: Database;
  appUrl: string;
  privateSignup?: PrivateSignupPolicy;
  /** Who may start a sign-up: `send` mails a link, `closed` sends nothing, `needs_code` refuses (a new copy without its code). */
  mayStart: (headers: Headers | undefined) => Promise<'send' | 'closed' | 'needs_code'>;
  sendLink: (email: string, link: string) => void;
  sendAlreadyHave: (email: string) => void;
  /** An account taken over by its link: its owner is told what it already held. */
  sendTakenOver: (email: string, takenOver: TakenOver) => void;
  /** An account just made here, or made earlier and never used: its owner's first. */
  sendWelcome: (email: string) => void;
  report: (error: unknown, route: string) => void;
}

/**
 * Deletes waiting sign-ups whose link ran out, so an email given to Create account and never finished is kept at most
 * about a day and an hour (the privacy page says so). Run every hour and at each new sign-up.
 */
export async function forgetEndedSignUps(db: Database, now = new Date()): Promise<void> {
  await db.delete(authOneTimeCodes).where(and(like(authOneTimeCodes.identifier, `${PREFIX}%`), lt(authOneTimeCodes.expiresAt, now)));
}

/** The email a waiting row holds, or nothing for a row that is not one of ours. */
function emailOf(value: string): string | undefined {
  try {
    const email = (JSON.parse(value) as { email?: unknown }).email;
    return typeof email === 'string' ? email : undefined;
  } catch {
    return undefined;
  }
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
/**
 * Ends every way into an account never confirmed and confirms it, for its email's owner: the account may have been
 * made by a stranger with that email. One transaction, the person's row locked: its sessions, its other ways to sign
 * in and its AI assistants end together, so of two takeovers at once the second finds it confirmed. With `password`
 * (a hash), that becomes its only password; without, its password is the one a reset just set, and is kept.
 * Answers whether it was taken over: false when it was confirmed already.
 */
/** What a takeover ended, and what it left for the owner to look at: social accounts and scheduled posts stay. */
export interface TakenOver {
  tookOver: boolean;
  /** AI assistants disconnected. */
  assistants: number;
  /** Other ways in ended: sessions, and sign-in methods other than the password. */
  endedWaysIn: number;
  /** Social accounts still connected, which stay. */
  socialAccounts: Array<{ network: SocialNetwork; handle: string; name: string }>;
  /** Posts still to go (scheduled or held), counted as the person counts them: one per draft. */
  posts: number;
}

export const NOTHING_TAKEN_OVER: TakenOver = { tookOver: false, assistants: 0, endedWaysIn: 0, socialAccounts: [], posts: 0 };

export async function takeOver(db: Database, userId: string, password?: string): Promise<TakenOver> {
  const done = await inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx.select({ confirmed: authUsers.emailVerified }).from(authUsers).where(eq(authUsers.id, userId)).for('update');
    if (!row || row.confirmed) return undefined;
    // The password row is made again, with a new id, even after a reset: a password change already under way writes to
    // the row it read, which is then gone.
    const [kept] = password ? [{ hash: password }] : await tx.select({ hash: authSignInMethods.password }).from(authSignInMethods).where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential')));
    const methods = await tx.delete(authSignInMethods).where(eq(authSignInMethods.userId, userId)).returning({ providerId: authSignInMethods.providerId });
    const sessions = await tx.delete(authSessions).where(eq(authSessions.userId, userId)).returning({ id: authSessions.id });
    const endedWaysIn = sessions.length + methods.filter((method) => method.providerId !== 'credential').length;
    if (kept?.hash) await tx.insert(authSignInMethods).values({ userId, providerId: 'credential', accountId: userId, password: kept.hash });
    await tx.update(authUsers).set({ emailVerified: true, updatedAt: new Date() }).where(eq(authUsers.id, userId));
    // What stays (docs/security.md says why), read in the same transaction, so the owner's email names it.
    const theirs = tx.select({ id: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
    const social = await tx.select({ network: socialAccounts.network, handle: socialAccounts.handle, name: socialAccounts.name }).from(socialAccounts).where(and(inArray(socialAccounts.accountId, theirs), ne(socialAccounts.status, 'disconnected')));
    const [toGo] = await tx.select({ count: sql<number>`count(distinct ${posts.draftId})::int` }).from(posts).where(and(inArray(posts.accountId, theirs), inArray(posts.status, ['scheduled', 'on_hold'])));
    return { ended: await endEveryAssistantIn(tx as unknown as Database, userId), endedWaysIn, social, posts: toGo?.count ?? 0 };
  });
  if (!done) return NOTHING_TAKEN_OVER;
  return { tookOver: true, assistants: reportEnded(db, done.ended), endedWaysIn: done.endedWaysIn, socialAccounts: done.social, posts: done.posts };
}

export function signUpByLink({ db, appUrl, mayStart, privateSignup, sendLink, sendAlreadyHave, sendTakenOver, sendWelcome, report }: SignUpByLinkDeps): BetterAuthPlugin {
  /** The waiting sign-up a token names, while its link lasts. */
  const waitingFor = async (token: string): Promise<Waiting | undefined> => {
    const [row] = await db
      .select({ value: authOneTimeCodes.value })
      .from(authOneTimeCodes)
      .where(and(eq(authOneTimeCodes.identifier, PREFIX + hashOf(token)), gt(authOneTimeCodes.expiresAt, new Date())));
    const email = row ? emailOf(row.value) : undefined;
    return email ? { email } : undefined;
  };

  return {
    id: 'builtiz-sign-up-by-link',
    endpoints: {
      /**
       * Answers the same for every email, at once, so the answer never says whether an email has an account. A new
       * email, or one whose account was never confirmed (an older sign-up), gets the link; a confirmed one gets
       * "You already have a Builtiz account". Emails go out without the answer waiting for them.
       */
      signUpStart: createAuthEndpoint('/sign-up/start', { method: 'POST', body: z.object({ email: z.string() }) }, async (ctx) => {
        const email = ctx.body.email.trim().toLowerCase();
        if (!SIGNUP_EMAIL.test(email) || email.length > 254) {
          // Shaped like an address, refused only for characters Builtiz does not take (an apostrophe, an &, a letter
          // beyond a to z): said, so the person uses another address rather than retyping this one.
          const others = email.replace(/[a-z0-9._+@-]/g, '');
          const lettersOnly = others !== '' && /^[\p{L}\p{M}'&]+$/u.test(others) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 254;
          throw new APIError('BAD_REQUEST', { message: lettersOnly ? SIGN_UP_WORDS.emailLetters : SIGN_UP_WORDS.email });
        }
        // The same reads on every path, so the time taken says little about whether the email has an account.
        const may = await mayStart(ctx.headers);
        const [existing] = await db.select({ confirmed: authUsers.emailVerified }).from(authUsers).where(eq(authUsers.email, email));
        await forgetEndedSignUps(db).catch((error: unknown) => report(error, 'POST /api/auth/sign-up/start'));
        if (existing?.confirmed) {
          sendAlreadyHave(email);
          return ctx.json({});
        }
        // Every email that has no confirmed account passes the copy's rule, an older unconfirmed one too: the answer
        // is then the same for both, and a copy that is not open makes no account usable by a link.
        if (may === 'needs_code') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.needsCode, code: 'needs_setup_code' });
        if (may === 'closed') return ctx.json({});
        const token = randomBytes(32).toString('base64url');
        const waiting: Waiting = { email };
        await db.insert(authOneTimeCodes).values({ identifier: PREFIX + hashOf(token), value: JSON.stringify(waiting), expiresAt: new Date(Date.now() + LINK_LIVES_MS) });
        sendLink(email, `${appUrl}/choose-password?token=${token}`);
        return ctx.json({});
      }),

      /** Whose link this is, for the screen to name. Reads only: a mail scanner that opens the link changes nothing. */
      signUpPeek: createAuthEndpoint('/sign-up/peek', { method: 'POST', body: z.object({ token: z.string() }) }, async (ctx) => {
        const waiting = isPrivateSignupToken(ctx.body.token)
          ? privateSignup && await peekPrivateSignup(db, privateSignup, ctx.body.token)
          : await waitingFor(ctx.body.token);
        if (!waiting) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.dead, code: 'link_dead' });
        return ctx.json({ email: waiting.email });
      }),

      /**
       * Makes the account with the password chosen here, confirmed, and signs this browser in. The link works once:
       * its row is deleted first, and only one request can delete it. An older account never confirmed is taken over:
       * whoever made it may have been a stranger, so every way to sign in to it, its sessions and its AI assistants
       * end, and the password chosen here is its only one.
       */
      signUpFinish: createAuthEndpoint('/sign-up/finish', { method: 'POST', body: z.object({ token: z.string(), password: z.string() }) }, async (ctx) => {
        const { token, password } = ctx.body;
        if (password.length < 10) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.tooShort });
        if (password.length > 128) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.tooLong });
        if (isPrivateSignupToken(token)) {
          const result = privateSignup
            ? await finishPrivateSignup(db, privateSignup, token, () => ctx.context.password.hash(password))
            : { kind: 'dead' as const };
          if (result.kind === 'dead') throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.dead, code: 'link_dead' });
          if (result.kind === 'taken') throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.taken, code: 'account_exists' });
          if (result.kind === 'closed') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.closed, code: 'sign_ups_closed' });
          void reportAccountCreated(db, result.user.id, { id: result.methodId, providerId: 'credential' });
          sendWelcome(result.user.email);
          // The account and its password are already committed. If session creation fails, ordinary sign-in still works.
          const session = await ctx.context.internalAdapter.createSession(result.user.id);
          await setSessionCookie(ctx, { session, user: result.user });
          return ctx.json({ email: result.user.email });
        }
        const identifier = PREFIX + hashOf(token);
        const [used] = await db
          .delete(authOneTimeCodes)
          .where(and(eq(authOneTimeCodes.identifier, identifier), gt(authOneTimeCodes.expiresAt, new Date())))
          .returning({ value: authOneTimeCodes.value, expiresAt: authOneTimeCodes.expiresAt });
        const email = used ? emailOf(used.value) : undefined;
        if (!used || !email) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.dead, code: 'link_dead' });
        // A refusal that is not about the link (the set-up code, sign-ups closed) does not spend it.
        const giveBack = () => db.insert(authOneTimeCodes).values({ identifier, value: used.value, expiresAt: used.expiresAt }).catch(() => undefined);
        const taken = () => new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.taken, code: 'account_exists' });
        const hash = await ctx.context.password.hash(password);
        const found = await ctx.context.internalAdapter.findUserByEmail(email);
        if (found?.user.emailVerified) throw taken();

        let user = found?.user;
        if (user) {
          // The copy's rule again, as for a new account (`validateUserInfo` runs only when an account is made).
          const may = await mayStart(ctx.headers);
          if (may !== 'send') {
            await giveBack();
            if (may === 'closed') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.closed, code: 'sign_ups_closed' });
            throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.needsCode, code: 'needs_setup_code' });
          }
          const takenOver = await takeOver(db, user.id, hash);
          if (!takenOver.tookOver) throw taken();
          // Told only when there was something to take over: someone who just chose the first password of an account
          // nobody used is not told their devices were signed out.
          if (takenOver.assistants + takenOver.endedWaysIn + takenOver.socialAccounts.length + takenOver.posts > 0) sendTakenOver(email, takenOver);
          else sendWelcome(email);
          user = { ...user, emailVerified: true };
        } else {
          try {
            // Who may create an account is decided in one place, `validateUserInfo` (auth.ts), which reads the set-up
            // code from this browser's cookie.
            // Made unconfirmed, and confirmed only once its password is in: if that fails, the given-back link finishes
            // it later as a takeover, so there is never a confirmed account without its password.
            user = await ctx.context.internalAdapter.createUser({ email, name: '', emailVerified: false }, { method: 'email-password' });
          } catch (error) {
            const code = (error as { body?: { code?: unknown } }).body?.code;
            if (code === 'sign_ups_closed' || code === 'needs_setup_code') await giveBack();
            if (code === 'sign_ups_closed') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.closed, code: 'sign_ups_closed' });
            if (code === 'needs_setup_code') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.needsCode, code: 'needs_setup_code' });
            // Made by a network sign-in in the meantime: the person has an account.
            if ((await db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email))).length > 0) throw taken();
            throw error;
          }
          const made = user.id;
          try {
            await ctx.context.internalAdapter.linkAccount({ userId: made, providerId: 'credential', accountId: made, password: hash });
          } catch (error) {
            await giveBack();
            throw error;
          }
          await db.update(authUsers).set({ emailVerified: true, updatedAt: new Date() }).where(eq(authUsers.id, made));
          user = { ...user, emailVerified: true };
          sendWelcome(email);
        }
        // The email's other waiting links are spent too: the account is made. Each row's value is exactly what start wrote.
        await db.delete(authOneTimeCodes).where(and(like(authOneTimeCodes.identifier, `${PREFIX}%`), eq(authOneTimeCodes.value, JSON.stringify({ email } satisfies Waiting))));
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ email });
      }),
    },
  };
}
