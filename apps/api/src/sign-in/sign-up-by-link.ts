import { createHash, randomBytes } from 'node:crypto';
import { authOneTimeCodes, authSessions, authSignInMethods, authUsers, type Database } from '@builtiz/db';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { and, eq, gt, like, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { disconnectEveryAssistant } from '../assistants.js';

/**
 * Create account with email (Register, 16 Dec, "1c"). The form asks only for the email. The emailed link opens a
 * screen where the inbox's owner chooses the password, typed once, and that makes the account. Nothing exists before
 * then: a stranger who types someone's email leaves no account and no password behind, so the email's owner never
 * finds a stranger's password on their account.
 *
 * A waiting sign-up is a row in `auth_one_time_codes`: `sign-up:` and the hash of the link's token, so a copy of the
 * database cannot finish one. Its value holds the email and, on a new copy, the set-up code's hash from the browser
 * that started it, so the link may be opened in another browser.
 */
const PREFIX = 'sign-up:';
const LINK_LIVES_MS = 24 * 60 * 60 * 1000;

export const SIGN_UP_WORDS = {
  dead: 'This link no longer works. Create your account again to get a new one.',
  email: 'Enter an email address, like name@company.com.',
  tooShort: 'Choose a password of at least 10 characters. Nothing was created.',
  tooLong: 'A password can have at most 128 characters. Nothing was created.',
  taken: 'You already have an account with this email. Sign in, or choose "Forgot password?" there.',
  closed: 'This copy of Builtiz is not taking new accounts. Nothing was created.',
  needsCode: 'Enter the newest set-up code from the log first. Nothing was created.',
} as const;

interface Waiting {
  email: string;
  /** The set-up code's hash, on a copy still waiting for its first person. */
  setupPass?: string;
}

export interface SignUpByLinkDeps {
  db: Database;
  appUrl: string;
  /** Who may start a sign-up: `send` mails a link, `closed` sends nothing, `needs_code` refuses (a new copy without its code). */
  mayStart: (headers: Headers | undefined) => Promise<{ kind: 'send'; setupPass?: string } | { kind: 'closed' } | { kind: 'needs_code' }>;
  sendLink: (email: string, link: string) => void;
  sendAlreadyHave: (email: string) => void;
  report: (error: unknown, route: string) => void;
}

/**
 * Deletes waiting sign-ups whose link ran out, so an email given to Create account and never finished is kept at most
 * about a day and an hour (the privacy page says so). Run every hour and at each new sign-up.
 */
export async function forgetEndedSignUps(db: Database, now = new Date()): Promise<void> {
  await db.delete(authOneTimeCodes).where(and(like(authOneTimeCodes.identifier, `${PREFIX}%`), lt(authOneTimeCodes.expiresAt, now)));
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const EMAIL = /^\S+@\S+\.\S+$/;

export function signUpByLink({ db, appUrl, mayStart, sendLink, sendAlreadyHave, report }: SignUpByLinkDeps): BetterAuthPlugin {
  /** The waiting sign-up a token names, while its link lasts. */
  const waitingFor = async (token: string): Promise<Waiting | undefined> => {
    const [row] = await db
      .select({ value: authOneTimeCodes.value })
      .from(authOneTimeCodes)
      .where(and(eq(authOneTimeCodes.identifier, PREFIX + hashOf(token)), gt(authOneTimeCodes.expiresAt, new Date())));
    return row ? (JSON.parse(row.value) as Waiting) : undefined;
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
        if (!EMAIL.test(email) || email.length > 254) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.email });
        const [existing] = await db.select({ confirmed: authUsers.emailVerified }).from(authUsers).where(eq(authUsers.email, email));
        if (existing?.confirmed) {
          sendAlreadyHave(email);
          return ctx.json({});
        }
        // An older account never confirmed is not a new account: its email's owner may always finish it.
        const may: Awaited<ReturnType<SignUpByLinkDeps['mayStart']>> = existing ? { kind: 'send' } : await mayStart(ctx.headers);
        if (may.kind === 'needs_code') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.needsCode, code: 'needs_setup_code' });
        if (may.kind === 'closed') return ctx.json({});
        await forgetEndedSignUps(db).catch((error: unknown) => report(error, 'POST /api/auth/sign-up/start'));
        const token = randomBytes(32).toString('base64url');
        const waiting: Waiting = { email, ...(may.setupPass ? { setupPass: may.setupPass } : {}) };
        await db.insert(authOneTimeCodes).values({ identifier: PREFIX + hashOf(token), value: JSON.stringify(waiting), expiresAt: new Date(Date.now() + LINK_LIVES_MS) });
        sendLink(email, `${appUrl}/choose-password?token=${token}`);
        return ctx.json({});
      }),

      /** Whose link this is, for the screen to name. Reads only: a mail scanner that opens the link changes nothing. */
      signUpPeek: createAuthEndpoint('/sign-up/peek', { method: 'POST', body: z.object({ token: z.string() }) }, async (ctx) => {
        const waiting = await waitingFor(ctx.body.token);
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
        const [used] = await db
          .delete(authOneTimeCodes)
          .where(and(eq(authOneTimeCodes.identifier, PREFIX + hashOf(token)), gt(authOneTimeCodes.expiresAt, new Date())))
          .returning({ value: authOneTimeCodes.value });
        if (!used) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.dead, code: 'link_dead' });
        const waiting = JSON.parse(used.value) as Waiting;
        const hash = await ctx.context.password.hash(password);
        const found = await ctx.context.internalAdapter.findUserByEmail(waiting.email);
        if (found?.user.emailVerified) throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.taken, code: 'account_exists' });

        let user = found?.user;
        if (user) {
          const userId = user.id;
          await db.transaction(async (tx) => {
            await tx.delete(authSignInMethods).where(eq(authSignInMethods.userId, userId));
            await tx.delete(authSessions).where(eq(authSessions.userId, userId));
            await tx.update(authUsers).set({ emailVerified: true, updatedAt: new Date() }).where(eq(authUsers.id, userId));
          });
          await disconnectEveryAssistant(db, userId).catch((error: unknown) => report(error, 'POST /api/auth/sign-up/finish'));
          user = { ...user, emailVerified: true };
        } else {
          try {
            // Who may create an account is decided in one place, `validateUserInfo` (auth.ts), which reads the set-up
            // code carried here: the browser that opens the link may not be the one that typed it.
            user = await ctx.context.internalAdapter.createUser(
              { email: waiting.email, name: '', emailVerified: true },
              { method: 'email-password', ...(waiting.setupPass ? { setupPass: waiting.setupPass } : {}) } as { method: 'email-password' },
            );
          } catch (error) {
            const code = (error as { body?: { code?: unknown } }).body?.code;
            if (code === 'sign_ups_closed') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.closed, code: 'sign_ups_closed' });
            if (code === 'needs_setup_code') throw new APIError('FORBIDDEN', { message: SIGN_UP_WORDS.needsCode, code: 'needs_setup_code' });
            // Made by a network sign-in in the meantime: the person has an account.
            if ((await db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, waiting.email))).length > 0) {
              throw new APIError('BAD_REQUEST', { message: SIGN_UP_WORDS.taken, code: 'account_exists' });
            }
            throw error;
          }
        }
        await ctx.context.internalAdapter.linkAccount({ userId: user.id, providerId: 'credential', accountId: user.id, password: hash });
        // The email's other waiting links are spent too: the account is made.
        await db
          .delete(authOneTimeCodes)
          .where(and(like(authOneTimeCodes.identifier, `${PREFIX}%`), sql`${authOneTimeCodes.value}::jsonb->>'email' = ${waiting.email}`));
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ email: waiting.email });
      }),
    },
  };
}
